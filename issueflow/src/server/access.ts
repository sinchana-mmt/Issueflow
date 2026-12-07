import type { Prisma } from "@prisma/client";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { can, hasFullCompanyAccess, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

const person = { select: { id: true, name: true } };

/**
 * Company access control. ADMIN and SUPERADMIN always see every company (they
 * are the ones who manage grants — restricting them could lock an admin out
 * of a company they need to administer). HANDLER and VIEWER see only
 * companies an admin has explicitly granted them, via CompanyAccess rows.
 *
 * A restricted user hitting a company/issue they can't see gets the same
 * 404 as a genuinely missing record — never 403 — so the existence of a
 * company they have no access to is not revealed.
 */
export async function hasCompanyAccess(actor: Actor, companyId: string) {
  if (hasFullCompanyAccess(actor)) return true;
  const grant = await prisma.companyAccess.findUnique({
    where: { userId_companyId: { userId: actor.id, companyId } },
    select: { id: true },
  });
  return Boolean(grant);
}

export async function assertCompanyAccess(actor: Actor, companyId: string) {
  if (!(await hasCompanyAccess(actor, companyId))) throw notFound("Company not found");
}

/**
 * The Prisma where-fragment that scopes any issue/company query to what the
 * actor can see. AND this into an existing `where` object. Returns `{}`
 * (no restriction) for ADMIN/SUPERADMIN.
 */
export function companyScopeWhere(actor: Actor): Prisma.CompanyWhereInput {
  if (hasFullCompanyAccess(actor)) return {};
  return { access: { some: { userId: actor.id } } };
}

/**
 * Issues the actor can see: every issue of a granted company, plus any issue
 * they are assigned to, reported, or were escalated to (the same rule as
 * isIssueParticipant), so lists, the dashboard, reports and exports agree with
 * what the issue page lets them open.
 */
export function issueCompanyScopeWhere(actor: Actor): Prisma.IssueWhereInput {
  if (hasFullCompanyAccess(actor)) return {};
  return {
    OR: [
      { company: { access: { some: { userId: actor.id } } } },
      { assigneeId: actor.id },
      { reporterId: actor.id },
      { escalatedToId: actor.id },
    ],
  };
}

export async function assertCompany(companyId: string, actor?: Actor) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw notFound("Company not found");
  if (actor) await assertCompanyAccess(actor, companyId);
  return company;
}

export async function assertIssue(issueId: string, actor?: Actor) {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      company: { select: { id: true, key: true, name: true, compId: true, archivedAt: true } },
      branch: { select: { id: true, code: true, name: true } },
      assignee: person,
      reporter: person,
      escalatedTo: person,
    },
  });
  if (!issue) throw notFound("Issue not found");
  if (actor && !isIssueParticipant(actor, issue)) await assertCompanyAccess(actor, issue.companyId);
  return issue;
}

/**
 * Being assigned, reporting, or escalated to an issue grants that one issue
 * even without a CompanyAccess grant — an admin assigning someone to a
 * company they have not granted access to would otherwise hand them a ticket
 * they can never open. The issue also shows in their lists and dashboard
 * (issueCompanyScopeWhere), but no other issue of that company does.
 */
export function isIssueParticipant(actor: Pick<Actor, "id">, issue: { assigneeId: string | null; reporterId: string | null; escalatedToId: string | null }) {
  return issue.assigneeId === actor.id || issue.reporterId === actor.id || issue.escalatedToId === actor.id;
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
