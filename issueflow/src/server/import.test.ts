import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor, company } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { allocateNumbers, importIssues, matchBranch } from "@/server/import";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const admin = actor("ADMIN");

async function sheet(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Issues").addRows(rows);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  return new File([bytes], "tracker.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

const branches = [
  { id: "b1", code: "K-01", name: "Mysore plant", archivedAt: null },
  { id: "b2", code: "K-20", name: "Old site", archivedAt: new Date() },
];

beforeEach(() => {
  vi.resetAllMocks();
  db.appSetting.findUnique.mockResolvedValue({ timezone: "Asia/Kolkata" });
  db.company.findUnique.mockImplementation(async ({ where }) => (where.id === "c1" || where.compId === "ACME-CORP" ? { ...company, nextIssueNumber: 7 } : null));
  db.branch.findMany.mockResolvedValue(branches);
  db.company.update.mockResolvedValue({ nextIssueNumber: 9 });
  db.issue.createMany.mockResolvedValue({ count: 2 });
  db.comment.createMany.mockResolvedValue({ count: 2 });
  db.activityLog.createMany.mockResolvedValue({ count: 2 });
  db.user.findMany.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue({ name: "Admin" });
  db.adminAudit.create.mockResolvedValue({});
  db.branch.create.mockImplementation(async ({ data }) => ({ id: `new-${data.code}`, ...data }));
});

describe("matchBranch", () => {
  it("matches by code in any spelling or by name", () => {
    expect(matchBranch("k01", branches, false).branch?.id).toBe("b1");
    expect(matchBranch("K 01", branches, false).branch?.id).toBe("b1");
    expect(matchBranch("mysore plant", branches, false).branch?.id).toBe("b1");
  });

  it("warns on unknown and archived branches, or plans to create unknown ones", () => {
    expect(matchBranch("K-09", branches, false)).toEqual({ warning: expect.stringMatching(/Unknown branch "K-09"/) });
    expect(matchBranch("K-20", branches, true)).toEqual({ warning: "Branch K-20 is archived; no branch set" });
    expect(matchBranch("K-09", branches, true)).toEqual({ create: { code: "K-09", name: "K-09" } });
    expect(matchBranch("", branches, true)).toEqual({});
  });
});

describe("importIssues", () => {
  const rows = [
    ["Issue", "Date and Time", "Branch", "Status", "Person contacted", "Solution"],
    ["Label missing", "05/12/2026 (1:00am)", "K-01", "Closed", "Ravi", "Reprinted"],
    ["Label missing", "05/12/2026 (1:00am)", "K-01", "Closed", "Ravi", "Reprinted"],
  ];

  it("imports identical rows as separate issues: duplicates are never skipped", async () => {
    const result = await importIssues(admin, "c1", await sheet(rows), { dryRun: false });
    const created = db.issue.createMany.mock.calls[0][0].data;
    expect(created).toHaveLength(2);
    expect(created.map((row: { title: string }) => row.title)).toEqual(["Label missing", "Label missing"]);
    expect(created.map((row: { number: number }) => row.number)).toEqual([7, 8]);
    expect(result).toMatchObject({ total: 2, imported: 2, willImport: 2 });
    expect(result).not.toHaveProperty("duplicates");
    expect(db.issue.findMany).not.toHaveBeenCalled();
  });

  it("keeps the sheet date as reportedAt, closes at the import time and never backdates createdAt", async () => {
    const before = Date.now();
    await importIssues(admin, "c1", await sheet(rows), { dryRun: false });
    const [row] = db.issue.createMany.mock.calls[0][0].data;
    expect(row.reportedAt.toISOString()).toBe("2026-12-04T19:30:00.000Z");
    expect(row.createdAt).toBeUndefined();
    expect(row.closedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.branchId).toBe("b1");
    const activity = db.activityLog.createMany.mock.calls[0][0].data;
    expect(activity[0].createdAt).toBeUndefined();
  });

  it("puts contact and solution in an internal comment, not the description", async () => {
    await importIssues(admin, "c1", await sheet(rows), { dryRun: false });
    const [row] = db.issue.createMany.mock.calls[0][0].data;
    expect(row.description).toBeNull();
    const [note] = db.comment.createMany.mock.calls[0][0].data;
    expect(note).toMatchObject({ internal: true, issueId: row.id });
    expect(note.body).toContain("Ravi");
    expect(note.body).toContain("Reprinted");
  });

  it("previews the same numbers the import will use, and writes nothing", async () => {
    const preview = await importIssues(admin, "c1", await sheet(rows), { dryRun: true });
    expect(preview.rows.map((row) => row.key)).toEqual(["ACME-0007", "ACME-0008"]);
    expect(preview.rows[0]).toMatchObject({ reportedAt: "2026-12-05", branch: "K-01" });
    expect(db.$transaction).not.toHaveBeenCalled();
    const real = await importIssues(admin, "c1", await sheet(rows), { dryRun: false });
    expect(real.rows.map((row) => row.key)).toEqual(preview.rows.map((row) => row.key));
    expect(allocateNumbers(7, 2)).toEqual([7, 8]);
  });

  it("lists unknown branches as warnings, or creates them when asked", async () => {
    const unknown = [["Issue", "Branch"], ["Fan noise", "K-09"]];
    const warned = await importIssues(admin, "c1", await sheet(unknown), { dryRun: true });
    expect(warned.rows[0].warnings).toEqual([expect.stringMatching(/Unknown branch "K-09"/)]);
    expect(warned.newBranches).toEqual([]);

    db.company.update.mockResolvedValue({ nextIssueNumber: 8 });
    const created = await importIssues(admin, "c1", await sheet(unknown), { dryRun: false, createMissingBranches: true });
    expect(created.newBranches).toEqual(["K-09"]);
    expect(db.branch.create).toHaveBeenCalledWith({ data: { companyId: "c1", code: "K-09", name: "K-09" } });
    expect(db.issue.createMany.mock.calls[0][0].data[0].branchId).toBe("new-K-09");
  });

  it("accepts the customer reference (compId) instead of the company id", async () => {
    const result = await importIssues(admin, "acme-corp", await sheet(rows), { dryRun: true });
    expect(result.rows[0].key).toBe("ACME-0007");
  });

  it("sends admins one summary notification", async () => {
    db.user.findMany.mockResolvedValue([{ id: "boss" }]);
    await importIssues(admin, "c1", await sheet(rows), { dryRun: false });
    expect(db.notification.create.mock.calls.map((call) => call[0].data)).toEqual([
      expect.objectContaining({ userId: "boss", type: "ISSUE_CREATED", title: "2 issues imported into Acme" }),
    ]);
  });

  it("is admin only", async () => {
    await expect(importIssues(actor("HANDLER"), "c1", await sheet(rows), { dryRun: true })).rejects.toMatchObject({ status: 403 });
  });
});
