import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor, company, issueRow } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { issueCompanyScopeWhere } from "@/server/access";
import { createIssue, listIssues, updateIssue } from "@/server/issues";
import { parseIssueQuery } from "@/lib/issue-query";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const admin = actor("ADMIN");
const handler = actor("HANDLER");

beforeEach(() => {
  vi.resetAllMocks();
  db.appSetting.findUnique.mockResolvedValue({ timezone: "Asia/Kolkata" });
  db.company.findUnique.mockResolvedValue(company);
  db.companyAccess.findUnique.mockResolvedValue({ id: "grant" });
  db.user.findMany.mockResolvedValue([]);
  let next = 1;
  db.company.update.mockImplementation(async () => ({ nextIssueNumber: ++next, key: "ACME" }));
  db.issue.create.mockImplementation(async ({ data }) => issueRow({ ...data, id: `issue${data.number}` }));
  db.issue.findUnique.mockImplementation(async ({ where }) => issueRow({ id: where.id }));
  db.activityLog.create.mockResolvedValue({});
  db.notification.create.mockResolvedValue({});
});

describe("issueCompanyScopeWhere", () => {
  it("lets a handler see granted companies and every issue they take part in", () => {
    expect(issueCompanyScopeWhere(handler)).toEqual({
      OR: [
        { company: { access: { some: { userId: "handler" } } } },
        { assigneeId: "handler" },
        { reporterId: "handler" },
        { escalatedToId: "handler" },
      ],
    });
  });

  it("does not restrict admins", () => {
    expect(issueCompanyScopeWhere(admin)).toEqual({});
  });
});

describe("listIssues", () => {
  it("scopes to the actor, filters reported days in the organisation timezone and sorts stably", async () => {
    db.issue.count.mockResolvedValue(0);
    db.issue.findMany.mockResolvedValue([]);
    await listIssues(handler, parseIssueQuery({ createdFrom: "2026-12-05", createdTo: "2026-12-05" }));
    const args = db.issue.findMany.mock.calls[0][0];
    const [filters, scope] = args.where.AND;
    expect(scope).toEqual(issueCompanyScopeWhere(handler));
    expect(filters.reportedAt.gte.toISOString()).toBe("2026-12-04T18:30:00.000Z");
    expect(filters.reportedAt.lte.toISOString()).toBe("2026-12-05T18:29:59.999Z");
    expect(args.orderBy.at(-1)).toEqual({ id: "asc" });
  });
});

describe("createIssue", () => {
  const body = { companyId: "c1", title: "Label printer jams" };

  it("creates duplicates: the same title twice gives two issues with two numbers", async () => {
    await createIssue(handler, { ...body, reportedAt: "2026-12-05T01:00" });
    await createIssue(handler, { ...body, reportedAt: "2026-12-05T01:00" });
    const created = db.issue.create.mock.calls.map((call) => call[0].data);
    expect(created).toHaveLength(2);
    expect(created.map((data) => data.title)).toEqual([body.title, body.title]);
    expect(created[0].number).not.toBe(created[1].number);
    expect(db.issue.findFirst).not.toHaveBeenCalled();
  });

  it("stores the reported date typed in the organisation timezone, and never backdates createdAt", async () => {
    await createIssue(handler, { ...body, reportedAt: "2026-12-05T01:00" });
    const data = db.issue.create.mock.calls[0][0].data;
    expect(data.reportedAt.toISOString()).toBe("2026-12-04T19:30:00.000Z");
    expect(data.createdAt).toBeUndefined();
  });

  it("rejects a reported date in the future", async () => {
    await expect(createIssue(handler, { ...body, reportedAt: "2999-01-01T10:00" })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a branch of another company", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b9", companyId: "other", code: "X-1", name: "X", archivedAt: null });
    await expect(createIssue(handler, { ...body, branchId: "b9" })).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    expect(db.issue.create).not.toHaveBeenCalled();
  });

  it("rejects an archived branch and accepts an active one of the same company", async () => {
    db.branch.findUnique.mockResolvedValueOnce({ id: "b1", companyId: "c1", code: "K-01", name: "K-01", archivedAt: new Date() });
    await expect(createIssue(handler, { ...body, branchId: "b1" })).rejects.toMatchObject({ status: 400 });
    db.branch.findUnique.mockResolvedValueOnce({ id: "b1", companyId: "c1", code: "K-01", name: "K-01", archivedAt: null });
    await createIssue(handler, { ...body, branchId: "b1" });
    expect(db.issue.create.mock.calls[0][0].data.branchId).toBe("b1");
  });

  it("notifies every active admin except the creator", async () => {
    db.user.findMany.mockResolvedValue([{ id: "boss" }, { id: "root" }]);
    await createIssue(handler, body);
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ active: true, role: { in: ["ADMIN", "SUPERADMIN"] }, id: { not: "handler" } });
    const notes = db.notification.create.mock.calls.map((call) => call[0].data);
    expect(notes.map((note) => [note.userId, note.type])).toEqual([["boss", "ISSUE_CREATED"], ["root", "ISSUE_CREATED"]]);
    expect(notes[0].title).toBe("New issue ACME-0001");
  });
});

describe("updateIssue", () => {
  const current = issueRow({ reporterId: "handler", branchId: null, branch: null });

  beforeEach(() => {
    db.issue.findUnique.mockResolvedValue(current);
    db.issue.update.mockResolvedValue({});
  });

  it("moves an issue to a branch of its company and logs it", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b1", companyId: "c1", code: "K-01", name: "Mysore", archivedAt: null });
    await updateIssue(handler, "issue1", { branchId: "b1" });
    expect(db.issue.update.mock.calls[0][0].data.branch).toEqual({ connect: { id: "b1" } });
    expect(db.activityLog.create.mock.calls[0][0].data).toMatchObject({ action: "BRANCH_CHANGED", newValue: "K-01" });
  });

  it("refuses a branch of another company", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b9", companyId: "other", code: "X", name: "X", archivedAt: null });
    await expect(updateIssue(handler, "issue1", { branchId: "b9" })).rejects.toMatchObject({ status: 400 });
    expect(db.issue.update).not.toHaveBeenCalled();
  });

  it("changes the reported date", async () => {
    await updateIssue(handler, "issue1", { reportedAt: "2026-12-01T09:15" });
    expect(db.issue.update.mock.calls[0][0].data.reportedAt.toISOString()).toBe("2026-12-01T03:45:00.000Z");
    expect(db.activityLog.create.mock.calls[0][0].data).toMatchObject({ action: "REPORTED_AT_CHANGED", newValue: "2026-12-01 09:15" });
  });
});
