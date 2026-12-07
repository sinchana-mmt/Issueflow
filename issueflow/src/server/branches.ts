import type { Prisma } from "@prisma/client";
import { AppError, notFound } from "@/lib/errors";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { branchCreateSchema, branchPatchSchema, parseBody } from "@/lib/validators";
import { assertCan, assertCompany, assertCompanyAccess, audit } from "@/server/access";

/**
 * Branches are the sites or plants of one customer company (for example
 * Kaynes K-01 and K-09). They are managed with the company, under the same
 * company.manage permission, and an issue may name one of its company's branches.
 */

export function serializeBranch(branch: { id: string; companyId: string; code: string; name: string; contact: string | null; archivedAt: Date | null; _count?: { issues: number } }) {
  return {
    id: branch.id,
    companyId: branch.companyId,
    code: branch.code,
    name: branch.name,
    contact: branch.contact || "",
    archivedAt: branch.archivedAt?.toISOString() ?? null,
    issueCount: branch._count?.issues ?? 0,
  };
}

export async function listBranches(actor: Actor, companyId: string) {
  await assertCompany(companyId, actor);
  const branches = await prisma.branch.findMany({
    where: { companyId },
    include: { _count: { select: { issues: true } } },
    orderBy: [{ archivedAt: { sort: "desc", nulls: "first" } }, { code: "asc" }],
  });
  return branches.map(serializeBranch);
}

/** Active branches of several companies, for the create-issue form and the issue filters. */
export async function branchesForCompanies(companyIds: string[]) {
  if (companyIds.length === 0) return [];
  const branches = await prisma.branch.findMany({
    where: { companyId: { in: companyIds }, archivedAt: null },
    orderBy: [{ companyId: "asc" }, { code: "asc" }],
  });
  return branches.map(serializeBranch);
}

export async function createBranch(actor: Actor, companyId: string, body: unknown) {
  assertCan(actor, "company.manage");
  await assertCompany(companyId, actor);
  const input = parseBody(branchCreateSchema, body);
  await assertCodeFree(companyId, input.code);
  const branch = await prisma.branch.create({
    data: { companyId, code: input.code, name: input.name, contact: input.contact || null },
  });
  await audit(actor.id, "branch.create", "branch", branch.id, `${companyId}:${branch.code}`);
  return serializeBranch(branch);
}

export async function updateBranch(actor: Actor, branchId: string, body: unknown) {
  assertCan(actor, "company.manage");
  const existing = await prisma.branch.findUnique({ where: { id: branchId } });
  if (!existing) throw notFound("Branch not found");
  await assertCompanyAccess(actor, existing.companyId);
  const input = parseBody(branchPatchSchema, body);
  if (input.code && input.code !== existing.code) await assertCodeFree(existing.companyId, input.code);
  const branch = await prisma.branch.update({
    where: { id: branchId },
    data: {
      code: input.code,
      name: input.name,
      contact: input.contact,
      archivedAt: input.archived == null ? undefined : input.archived ? new Date() : null,
    },
  });
  await audit(actor.id, input.archived ? "branch.archive" : "branch.update", "branch", branch.id, `${branch.companyId}:${branch.code}`);
  return serializeBranch(branch);
}

async function assertCodeFree(companyId: string, code: string) {
  const clash = await prisma.branch.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } });
  if (clash) throw new AppError(400, "VALIDATION_ERROR", `This company already has a branch with code ${code}`);
}

/**
 * The branch an issue may use: it must belong to the issue's company and be
 * active. Returns null when no branch was chosen. A branch of another company
 * is a validation error, never silently ignored.
 */
export async function assertBranchForCompany(
  client: Pick<Prisma.TransactionClient, "branch">,
  companyId: string,
  branchId: string | null | undefined,
) {
  if (!branchId) return null;
  const branch = await client.branch.findUnique({ where: { id: branchId }, select: { id: true, companyId: true, code: true, name: true, archivedAt: true } });
  if (!branch || branch.companyId !== companyId) throw new AppError(400, "VALIDATION_ERROR", "Choose a branch of this issue's company");
  if (branch.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "That branch is archived");
  return branch;
}

/** Normalised branch code for text typed in a spreadsheet, such as "k 01" -> "K-01". */
export function branchCodeFrom(text: string) {
  return text.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20);
}
