import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import type { PrismaMock } from "@/test/prisma-mock";
import { branchesFromTitleTags, mergeCompaniesIntoBranches, validateMapping } from "@/server/merge";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const companies: Record<string, { id: string; key: string; name: string; contact: string | null; nextIssueNumber: number }> = {
  KAYNES: { id: "target", key: "KAYNES", name: "Kaynes", contact: null, nextIssueNumber: 11 },
  K01: { id: "src1", key: "K01", name: "Kaynes K-01", contact: "Ravi", nextIssueNumber: 3 },
};

beforeEach(() => {
  vi.resetAllMocks();
  db.company.findUnique.mockImplementation(async ({ where }) => companies[where.key] ?? null);
  db.branch.upsert.mockImplementation(async ({ create }) => ({ id: "branch-k01", ...create }));
  db.issue.findMany.mockResolvedValue([{ id: "i1", number: 1 }, { id: "i2", number: 2 }]);
  db.issue.update.mockResolvedValue({});
  db.activityLog.create.mockResolvedValue({});
  db.shareLink.updateMany.mockResolvedValue({ count: 1 });
  db.companyAccess.findMany.mockResolvedValue([{ userId: "u1", grantedById: "a" }, { userId: "u2", grantedById: "a" }]);
  db.companyAccess.findUnique.mockImplementation(async ({ where }) => (where.userId_companyId.userId === "u1" ? { id: "existing" } : null));
  db.companyAccess.create.mockResolvedValue({});
  db.companyAccess.deleteMany.mockResolvedValue({ count: 2 });
  db.branch.deleteMany.mockResolvedValue({ count: 0 });
  db.company.delete.mockResolvedValue({});
  db.company.update.mockResolvedValue({});
});

describe("validateMapping", () => {
  it("rejects bad mappings before touching anything", () => {
    expect(() => validateMapping([])).toThrow();
    expect(() => validateMapping({ KAYNES: [] })).toThrow(/non-empty/);
    expect(() => validateMapping({ KAYNES: ["KAYNES"] })).toThrow(/itself/);
    expect(() => validateMapping({ A: ["X"], B: ["x"] })).toThrow(/more than once/);
    expect(() => validateMapping({ A: ["B"], B: ["C"] })).toThrow(/both a target and a source/);
    expect(validateMapping({ kaynes: ["k01"] })).toEqual({ KAYNES: ["K01"] });
  });
});

describe("mergeCompaniesIntoBranches", () => {
  it("moves issues in reported order onto the target's next numbers and keeps the old ID in the history", async () => {
    const result = await mergeCompaniesIntoBranches({ KAYNES: ["K01"] }, { dryRun: false });
    expect(db.issue.findMany.mock.calls[0][0]).toMatchObject({ where: { companyId: "src1" }, orderBy: [{ reportedAt: "asc" }, { number: "asc" }] });
    expect(db.issue.update.mock.calls.map((call) => call[0].data)).toEqual([
      { companyId: "target", number: 11, branchId: "branch-k01" },
      { companyId: "target", number: 12, branchId: "branch-k01" },
    ]);
    expect(db.activityLog.create.mock.calls[0][0].data).toMatchObject({ action: "COMPANY_MERGED", oldValue: "K01-0001", newValue: "KAYNES-0011" });
    expect(db.branch.upsert.mock.calls[0][0].create).toEqual({ companyId: "target", code: "K01", name: "Kaynes K-01", contact: "Ravi" });
    expect(db.shareLink.updateMany).toHaveBeenCalledWith({ where: { companyId: "src1" }, data: { companyId: "target" } });
    expect(db.companyAccess.create).toHaveBeenCalledTimes(1);
    expect(db.company.delete).toHaveBeenCalledWith({ where: { id: "src1" } });
    expect(db.company.update).toHaveBeenCalledWith({ where: { id: "target" }, data: { nextIssueNumber: 13 } });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(result.dryRun).toBe(false);
    expect(result.report[0]).toContain("2 issue(s) renumbered KAYNES-0011..KAYNES-0012");
    expect(result.report[1]).toContain("WARNING");
  });

  it("dry run reports the same thing and rolls back", async () => {
    let rolledBack = false;
    db.$transaction.mockImplementation(async (work: (tx: PrismaMock) => Promise<unknown>) => {
      try {
        return await work(db);
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    });
    const result = await mergeCompaniesIntoBranches({ KAYNES: ["K01"] }, { dryRun: true });
    expect(rolledBack).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.report[0]).toContain("K01 -> KAYNES branch K01");
  });

  it("fails on an unknown company", async () => {
    await expect(mergeCompaniesIntoBranches({ KAYNES: ["NOPE"] }, { dryRun: false })).rejects.toThrow("Source company NOPE not found");
  });
});

describe("branchesFromTitleTags", () => {
  it("turns [K-01] title tags into branches and leaves multi-site titles alone", async () => {
    db.issue.findMany.mockResolvedValue([
      { id: "i1", title: "[K-01] Label missing", branchId: null },
      { id: "i2", title: "[k-01] Scanner", branchId: null },
      { id: "i3", title: "[K-01/K-09] Lot no", branchId: null },
      { id: "i4", title: "[note] plain", branchId: null },
    ]);
    db.branch.upsert.mockImplementation(async ({ create }) => ({ id: `b-${create.code}`, ...create }));
    const result = await branchesFromTitleTags("kaynes", { dryRun: false });
    expect(db.issue.update.mock.calls.map((call) => [call[0].where.id, call[0].data])).toEqual([
      ["i1", { title: "Label missing", branchId: "b-K-01" }],
      ["i2", { title: "Scanner", branchId: "b-K-01" }],
      ["i4", { title: "plain", branchId: "b-NOTE" }],
    ]);
    expect(db.branch.upsert).toHaveBeenCalledTimes(2);
    expect(result.report).toEqual(["KAYNES: 3 issue(s) moved to 2 branch(es) (K-01, NOTE)", "  1 issue(s) name several sites and were left unchanged."]);
  });
});
