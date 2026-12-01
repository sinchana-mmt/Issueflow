import type { Prisma } from "@prisma/client";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { can, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

const person = { select: { id: true, name: true } };

export async function assertCompany(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw notFound("Company not found");
  return company;
}

export async function assertIssue(issueId: string) {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      company: { select: { id: true, key: true, name: true, compId: true, archivedAt: true } },
      assignee: person,
      reporter: person,
      escalatedTo: person,
    },
  });
  if (!issue) throw notFound("Issue not found");
  return issue;
}

export function assertCan(actor: Actor, action: Parameters<typeof can>[1]) {
  if (!can(actor, action)) throw forbidden();
}

export async function assertActiveEmployee(userId: string | null | undefined) {
  if (!userId) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, active: true, role: true } });
  if (!user?.active) throw new AppError(400, "VALIDATION_ERROR", "Choose an active employee");
  return user;
}

export async function writeActivity(
  tx: Prisma.TransactionClient,
  input: {
    issueId: string;
    actorId?: string | null;
    actorName: string;
    action: string;
    field?: string;
    oldValue?: string | null;
    newValue?: string | null;
  },
) {
  await tx.activityLog.create({
    data: {
      issueId: input.issueId,
      actorId: input.actorId || null,
      actorName: input.actorName,
      action: input.action,
      field: input.field,
      oldValue: clip(input.oldValue),
      newValue: clip(input.newValue),
    },
  });
}

function clip(value: string | null | undefined) {
  if (value == null) return null;
  return value.length > 500 ? `${value.slice(0, 497)}...` : value;
}

export async function audit(actorId: string, action: string, targetType: string, targetId?: string, metadata?: string) {
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
  await prisma.adminAudit.create({
    data: { actorId, actorName: actor?.name || "Removed", action, targetType, targetId, metadata },
  });
}
