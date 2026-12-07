import fs from "node:fs/promises";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { COMPANY_COOKIE } from "@/lib/company";
import { AppError } from "@/lib/errors";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { companyCreateSchema, companyPatchSchema, parseBody } from "@/lib/validators";
import { assertCan, assertCompany, audit, companyScopeWhere } from "@/server/access";
import { storedPath } from "@/server/attachments";

const companyInclude = {
  createdBy: { select: { id: true, name: true } },
  _count: { select: { issues: true } },
} as const;

export async function listCompanies(query = "", actor?: Actor) {
  const q = query.trim();
  const where: Prisma.CompanyWhereInput = {
    ...(actor ? companyScopeWhere(actor) : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { key: { contains: q, mode: "insensitive" } },
            { compId: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const companies = await prisma.company.findMany({
    where,
    include: companyInclude,
    orderBy: { name: "asc" },
  });
  return companies.map(serializeCompany);
}

/** Companies visible to this actor, plus which one is selected in the header dropdown. */
export async function companyContext(actor: Actor) {
  const companies = await listCompanies("", actor);
  const selected = (await cookies()).get(COMPANY_COOKIE)?.value;
  if (!selected || selected === "all") return { companies, companyId: "" };
  const current = companies.find((company) => company.id === selected);
  return { companies, companyId: current?.id || "" };
}

export async function getCompany(companyId: string, actor?: Actor) {
  await assertCompany(companyId, actor);
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    include: {
      ...companyInclude,
      issues: {
        where: { archivedAt: null },
        orderBy: { updatedAt: "desc" },
        take: 20,
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          priority: true,
          updatedAt: true,
          company: { select: { key: true } },
        },
      },
      shareLinks: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          permission: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
          createdBy: { select: { name: true } },
          recipients: { orderBy: { createdAt: "asc" }, select: { id: true, email: true } },
        },
      },
    },
  });
  const counts = await prisma.issue.groupBy({
    by: ["status"],
    where: { companyId, archivedAt: null },
    _count: true,
  });
  return {
    ...serializeCompany(company),
    createdBy: company.createdBy,
    statusCounts: Object.fromEntries(counts.map((row) => [row.status, row._count])),
    issues: company.issues.map((issue) => ({
      id: issue.id,
      key: `${issue.company.key}-${String(issue.number).padStart(4, "0")}`,
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
      updatedAt: issue.updatedAt.toISOString(),
    })),
    shareLinks: company.shareLinks.map((link) => ({
      id: link.id,
      permission: link.permission,
      expiresAt: link.expiresAt?.toISOString() ?? null,
      revokedAt: link.revokedAt?.toISOString() ?? null,
      createdAt: link.createdAt.toISOString(),
      createdBy: link.createdBy?.name || "Removed",
      // Empty = open to anyone holding the link. Non-empty = only these emails can open it.
      recipients: link.recipients.map((recipient) => ({ id: recipient.id, email: recipient.email })),
    })),
  };
}

export async function createCompany(actor: Actor, body: unknown) {
  assertCan(actor, "company.manage");
  const input = parseBody(companyCreateSchema, body);
  const company = await prisma.company.create({
    data: {
      compId: input.compId,
      name: input.name,
      key: input.key,
      description: input.description || null,
      contact: input.contact || null,
      createdById: actor.id,
    },
    include: companyInclude,
  });
  await audit(actor.id, "company.create", "company", company.id, company.key);
  return serializeCompany(company);
}

export async function updateCompany(actor: Actor, companyId: string, body: unknown) {
  assertCan(actor, "company.manage");
  const existing = await assertCompany(companyId, actor);
  const input = parseBody(companyPatchSchema, body);
  if (input.key && input.key !== existing.key) {
    const issues = await prisma.issue.count({ where: { companyId } });
    if (issues > 0) throw new AppError(400, "VALIDATION_ERROR", "The company code cannot change after issues exist");
  }
  const company = await prisma.company.update({
    where: { id: companyId },
    data: {
      compId: input.compId,
      name: input.name,
      key: input.key,
      description: input.description,
      contact: input.contact,
      archivedAt: input.archived == null ? undefined : input.archived ? new Date() : null,
    },
    include: companyInclude,
  });
  await audit(actor.id, input.archived ? "company.archive" : "company.update", "company", company.id, company.key);
  return serializeCompany(company);
}

/**
 * Deletes a company and everything under it in one transaction: either all of
 * it goes or none of it does. Attachment files are removed from disk only after
 * the transaction commits, so a failed delete never leaves rows pointing at missing files.
 */
export async function deleteCompany(actor: Actor, companyId: string) {
  assertCan(actor, "company.manage");
  const company = await assertCompany(companyId, actor);
  const issueScope = { issue: { companyId } };
  const files = await prisma.$transaction(async (tx) => {
    const stored = await tx.attachment.findMany({ where: issueScope, select: { storedName: true } });
    await tx.comment.deleteMany({ where: issueScope });
    await tx.activityLog.deleteMany({ where: issueScope });
    await tx.assignment.deleteMany({ where: issueScope });
    await tx.escalation.deleteMany({ where: issueScope });
    await tx.attachment.deleteMany({ where: issueScope });
    await tx.notification.deleteMany({ where: issueScope });
    const issues = await tx.issue.deleteMany({ where: { companyId } });
    await tx.shareLink.deleteMany({ where: { companyId } });
    await tx.branch.deleteMany({ where: { companyId } });
    await tx.companyAccess.deleteMany({ where: { companyId } });
    await tx.company.delete({ where: { id: companyId } });
    return { stored, issues: issues.count };
  }, { timeout: 60_000, maxWait: 10_000 });
  await Promise.all(files.stored.map((file) => fs.unlink(storedPath(file.storedName)).catch(() => undefined)));
  await audit(actor.id, "company.delete", "company", companyId, `${company.key} (${files.issues} issues)`);
  return { deleted: true, key: company.key };
}

function serializeCompany(company: {
  id: string;
  compId: string;
  name: string;
  key: string;
  description?: string | null;
  contact?: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  createdBy?: { id: string; name: string } | null;
  _count?: { issues: number };
}) {
  return {
    id: company.id,
    compId: company.compId,
    name: company.name,
    key: company.key,
    description: company.description || "",
    contact: company.contact || "",
    archivedAt: company.archivedAt?.toISOString() ?? null,
    createdAt: company.createdAt.toISOString(),
    createdBy: company.createdBy || null,
    issueCount: company._count?.issues ?? 0,
  };
}
