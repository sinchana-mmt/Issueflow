import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor, issueRow } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { getDashboard } from "@/server/dashboard";
import { reportSummary } from "@/server/reports";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const handler = actor("HANDLER");

beforeEach(() => {
  vi.resetAllMocks();
  db.issue.count.mockResolvedValue(1);
  db.issue.groupBy.mockImplementation(async ({ by }) => {
    if (by[0] === "companyId") return [{ companyId: "c9", _count: 1 }];
    if (by[0] === "branchId") return [{ branchId: "b1", _count: 1 }];
    if (by[0] === "status") return [{ status: "OPEN", _count: 1 }];
    return [];
  });
  db.issue.findMany.mockResolvedValue([]);
  db.activityLog.findMany.mockResolvedValue([]);
  db.company.findMany.mockResolvedValue([{ id: "c9", name: "Ungranted Ltd", key: "UNG" }]);
  db.branch.findMany.mockResolvedValue([{ id: "b1", code: "K-01", name: "Mysore", companyId: "c9" }]);
  db.user.findMany.mockResolvedValue([]);
  db.appSetting.findUnique.mockResolvedValue({ timezone: "Asia/Kolkata" });
});

describe("getDashboard", () => {
  it("shows a handler the issues assigned to them even without a company grant", async () => {
    db.issue.findMany.mockImplementation(async ({ where }) => (JSON.stringify(where).includes('"assigneeId":"handler"') ? [issueRow({ assigneeId: "handler", companyId: "c9" })] : []));
    const data = await getDashboard(handler);
    const scope = db.issue.count.mock.calls[0][0].where.AND[1];
    expect(scope.OR).toContainEqual({ assigneeId: "handler" });
    expect(data.counts.total).toBe(1);
    expect(data.assigned).toHaveLength(1);
    // The company of a participant-only issue still gets its real name.
    expect(data.companies).toEqual([{ id: "c9", name: "Ungranted Ltd", key: "UNG", count: 1 }]);
  });

  it("filters and groups by branch", async () => {
    db.companyAccess.findUnique.mockResolvedValue({ id: "grant" });
    const data = await getDashboard(handler, "c9", "b1");
    expect(db.issue.count.mock.calls[0][0].where.AND[0]).toEqual({ archivedAt: null, companyId: "c9", branchId: "b1" });
    expect(data.branches).toEqual([{ id: "b1", code: "K-01", name: "Mysore", companyKey: "UNG", count: 1 }]);
  });
});

describe("reportSummary", () => {
  it("buckets months by reported date in the organisation timezone", async () => {
    db.issue.findMany.mockImplementation(async ({ select }) => {
      if (select?.reportedAt) return [{ reportedAt: new Date("2026-11-30T19:00:00.000Z") }]; // 1 Dec 00:30 IST
      if (select?.closedAt) return [{ closedAt: new Date("2026-12-31T20:00:00.000Z") }]; // 1 Jan 01:30 IST
      return [];
    });
    const report = await reportSummary(handler);
    expect(report.resolution).toEqual([
      { month: "2026-12", opened: 1, closed: 0 },
      { month: "2027-01", opened: 0, closed: 1 },
    ]);
  });
});
