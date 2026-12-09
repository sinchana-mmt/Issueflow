import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor, company } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { assertBranchForCompany, branchCodeFrom, createBranch, listBranches, updateBranch } from "@/server/branches";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const admin = actor("ADMIN");

beforeEach(() => {
  vi.resetAllMocks();
  db.company.findUnique.mockResolvedValue(company);
  db.user.findUnique.mockResolvedValue({ name: "Admin" });
  db.adminAudit.create.mockResolvedValue({});
});

describe("branches", () => {
  it("creates a branch with a normalised code", async () => {
    db.branch.findUnique.mockResolvedValue(null);
    db.branch.create.mockImplementation(async ({ data }) => ({ id: "b1", archivedAt: null, ...data }));
    const branch = await createBranch(admin, "c1", { code: " k-01 ", name: "Mysore plant" });
    expect(branch).toMatchObject({ code: "K-01", name: "Mysore plant", companyId: "c1" });
  });

  it("refuses a code the company already uses", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b0" });
    await expect(createBranch(admin, "c1", { code: "K-01", name: "Again" })).rejects.toMatchObject({ status: 400 });
  });

  it("needs company.manage", async () => {
    await expect(createBranch(actor("HANDLER"), "c1", { code: "K-01", name: "X" })).rejects.toMatchObject({ status: 403 });
    await expect(updateBranch(actor("HANDLER"), "b1", { archived: true })).rejects.toMatchObject({ status: 403 });
  });

  it("archives and restores", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b1", companyId: "c1", code: "K-01" });
    db.branch.update.mockImplementation(async ({ data }) => ({ id: "b1", companyId: "c1", code: "K-01", name: "X", contact: null, archivedAt: data.archivedAt ?? null }));
    expect((await updateBranch(admin, "b1", { archived: true })).archivedAt).not.toBeNull();
    expect(db.branch.update.mock.calls[0][0].data.archivedAt).toBeInstanceOf(Date);
    await updateBranch(admin, "b1", { archived: false });
    expect(db.branch.update.mock.calls[1][0].data.archivedAt).toBeNull();
  });

  it("lets a handler list any company's branches without a grant", async () => {
    db.company.findUnique.mockResolvedValue({ id: "c1", key: "ACME", name: "Acme", archivedAt: null });
    db.branch.findMany.mockResolvedValue([]);
    await expect(listBranches(actor("HANDLER"), "c1")).resolves.toEqual([]);
    expect(db.companyAccess.findUnique).not.toHaveBeenCalled();
  });

  it("only allows a branch of the issue's own company", async () => {
    db.branch.findUnique.mockResolvedValue({ id: "b9", companyId: "other", code: "X", name: "X", archivedAt: null });
    await expect(assertBranchForCompany(db as never, "c1", "b9")).rejects.toMatchObject({ status: 400, message: "Choose a branch of this issue's company" });
    db.branch.findUnique.mockResolvedValue(null);
    await expect(assertBranchForCompany(db as never, "c1", "missing")).rejects.toMatchObject({ status: 400 });
    await expect(assertBranchForCompany(db as never, "c1", null)).resolves.toBeNull();
  });

  it("normalises spreadsheet text into a code", () => {
    expect(branchCodeFrom(" k 01 ")).toBe("K-01");
    expect(branchCodeFrom("Kaynes / Plant #2")).toBe("KAYNES-PLANT-2");
  });
});
