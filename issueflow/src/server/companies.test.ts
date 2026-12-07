import fs from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor, company } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { deleteCompany } from "@/server/companies";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));
vi.mock("node:fs/promises", () => ({ default: { unlink: vi.fn(async () => undefined) } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const db = prisma as unknown as PrismaMock;
const admin = actor("ADMIN");

beforeEach(() => {
  vi.resetAllMocks();
  db.company.findUnique.mockResolvedValue(company);
  db.user.findUnique.mockResolvedValue({ name: "Admin" });
  db.adminAudit.create.mockResolvedValue({});
  db.attachment.findMany.mockResolvedValue([{ storedName: "a.pdf" }, { storedName: "b.png" }]);
  for (const model of ["comment", "activityLog", "assignment", "escalation", "attachment", "notification", "shareLink", "branch", "companyAccess"]) {
    db[model].deleteMany.mockResolvedValue({ count: 0 });
  }
  db.issue.deleteMany.mockResolvedValue({ count: 3 });
  db.company.delete.mockResolvedValue({});
});

describe("deleteCompany", () => {
  it("deletes everything in one transaction and unlinks files only afterwards", async () => {
    const order: string[] = [];
    db.$transaction.mockImplementation(async (work: (tx: PrismaMock) => Promise<unknown>) => {
      order.push("begin");
      const result = await work(db);
      order.push("commit");
      return result;
    });
    vi.mocked(fs.unlink).mockImplementation(async () => {
      order.push("unlink");
    });
    await expect(deleteCompany(admin, "c1")).resolves.toEqual({ deleted: true, key: "ACME" });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["begin", "commit", "unlink", "unlink"]);
    expect(db.issue.deleteMany).toHaveBeenCalledWith({ where: { companyId: "c1" } });
    expect(db.comment.deleteMany).toHaveBeenCalledWith({ where: { issue: { companyId: "c1" } } });
    expect(db.company.delete).toHaveBeenCalledWith({ where: { id: "c1" } });
  });

  it("keeps every file when the transaction fails", async () => {
    db.company.delete.mockRejectedValue(new Error("constraint"));
    await expect(deleteCompany(admin, "c1")).rejects.toThrow("constraint");
    expect(fs.unlink).not.toHaveBeenCalled();
  });

  it("is admin only", async () => {
    await expect(deleteCompany(actor("HANDLER"), "c1")).rejects.toMatchObject({ status: 403 });
  });
});
