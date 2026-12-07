import fs from "node:fs/promises";
import type { Prisma } from "@prisma/client";
import { PRIORITY_LABEL, STATUS_LABEL, type IssueStatus } from "@/lib/constants";
import { AppError, conflict } from "@/lib/errors";
import { formatIssueKey } from "@/lib/keys";
import { issueOrder, issueWhere, parseIssueQuery, type IssueListQuery } from "@/lib/issue-query";
import { canChangeStatus, canEditIssue, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import type { IssueCard } from "@/lib/types";
import { issueCreateSchema, issuePatchSchema, parseBody } from "@/lib/validators";
import { localDateTime, parseDateTimeInZone } from "@/lib/timezone";
import { assertTransition } from "@/lib/workflow";
import { storedPath } from "@/server/attachments";
import { assertBranchForCompany } from "@/server/branches";
import { assertActiveEmployee, assertCan, assertCompany, assertCompanyAccess, assertIssue, audit, isIssueParticipant, issueCompanyScopeWhere, writeActivity } from "@/server/access";
import { notify } from "@/server/notifications";
import { notifyParticipants } from "@/server/participants";
import { orgTimeZone } from "@/server/settings";

const listInclude = {
  company: { select: { id: true, key: true, name: true, compId: true } },
  branch: { select: { id: true, code: true, name: true } },
  assignee: { select: { id: true, name: true } },
  reporter: { select: { id: true, name: true } },
  escalatedTo: { select: { id: true, name: true } },
} as const;

type ListRow = Prisma.IssueGetPayload<{ include: typeof listInclude }>;

export async function listIssues(actor: Actor, query: IssueListQuery) {
  const timeZone = await orgTimeZone();
  const where: Prisma.IssueWhereInput = { AND: [issueWhere(query, actor.id, timeZone), issueCompanyScopeWhere(actor)] };
  const [total, rows] = await prisma.$transaction([
    prisma.issue.count({ where }),
    prisma.issue.findMany({
      where,
      include: listInclude,
      orderBy: issueOrder(query),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    issues: rows.map(serializeCard),
  };
}

export function issuesFromRequest(actor: Actor, source: Record<string, string | string[] | undefined>) {
  return listIssues(actor, parseIssueQuery(source));
}

export async function getIssue(issueId: string, actor?: Actor) {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      ...listInclude,
      comments: { orderBy: { createdAt: "asc" }, include: { author: { select: { id: true, name: true } } } },
      attachments: { orderBy: { createdAt: "asc" }, include: { uploadedBy: { select: { id: true, name: true } } } },
      activities: { orderBy: { createdAt: "desc" }, take: 100, include: { actor: { select: { id: true, name: true } } } },
      assignments: {
        orderBy: { createdAt: "desc" },
        include: { actor: { select: { name: true } }, fromUser: { select: { name: true } }, toUser: { select: { name: true } } },
      },
      escalations: {
        orderBy: { createdAt: "desc" },
        include: { actor: { select: { name: true } }, fromUser: { select: { name: true } }, toUser: { select: { name: true } } },
      },
    },
  });
  if (!issue) throw new AppError(404, "NOT_FOUND", "Issue not found");
  if (actor && !isIssueParticipant(actor, issue)) await assertCompanyAccess(actor, issue.companyId);
  return {
    ...serializeCard(issue),
    description: issue.description || "",
    comments: issue.comments.map((comment) => ({
      id: comment.id,
      body: comment.body,
      authorName: comment.authorName,
      authorId: comment.authorId,
      createdAt: comment.createdAt.toISOString(),
      customer: Boolean(comment.shareLinkId),
      internal: comment.internal,
    })),
    attachments: issue.attachments.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      createdAt: file.createdAt.toISOString(),
      uploadedByName: file.uploadedByName,
      uploadedById: file.uploadedById,
      shareable: file.shareable,
    })),
    activity: issue.activities.map((entry) => ({
      id: entry.id,
      action: entry.action,
      field: entry.field,
      oldValue: entry.oldValue,
      newValue: entry.newValue,
      createdAt: entry.createdAt.toISOString(),
      actorName: entry.actorName,
    })),
    assignments: issue.assignments.map((row) => ({
      id: row.id,
      actorName: row.actorName || row.actor?.name || "Removed",
      fromName: row.fromUser?.name || "Unassigned",
      toName: row.toUser?.name || "Unassigned",
      createdAt: row.createdAt.toISOString(),
    })),
    escalations: issue.escalations.map((row) => ({
      id: row.id,
      actorName: row.actorName || row.actor?.name || "Removed",
      fromName: row.fromUser?.name || "Nobody",
      toName: row.toName || row.toUser?.name || "Removed",
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function createIssue(actor: Actor, body: unknown) {
  assertCan(actor, "issue.create");
  const input = parseBody(issueCreateSchema, body);
  const company = await assertCompany(input.companyId, actor);
  if (company.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Archived companies cannot receive new issues");
  if (input.assigneeId) {
    assertCan(actor, "issue.assign");
    await assertActiveEmployee(input.assigneeId);
  }
  const branch = await assertBranchForCompany(prisma, company.id, input.branchId);
  const reportedAt = await reportedAtFrom(input.reportedAt);
  // Admins hear about every new issue. Duplicates are allowed: nothing here checks for an existing issue with the same title.
  const admins = await prisma.user.findMany({
    where: { active: true, role: { in: ["ADMIN", "SUPERADMIN"] }, id: { not: actor.id } },
    select: { id: true },
  });
  const issueId = await prisma.$transaction(async (tx) => {
    const updated = await tx.company.update({
      where: { id: company.id },
      data: { nextIssueNumber: { increment: 1 } },
      select: { nextIssueNumber: true, key: true },
    });
    const number = updated.nextIssueNumber - 1;
    const created = await tx.issue.create({
      data: {
        companyId: company.id,
        branchId: branch?.id ?? null,
        number,
        title: input.title,
        description: input.description || null,
        status: input.status,
        priority: input.priority,
        assigneeId: input.assigneeId || null,
        reporterId: actor.id,
        reporterName: actor.name,
        dueDate: asDate(input.dueDate),
        reportedAt: reportedAt ?? undefined,
        closedAt: input.status === "CLOSED" ? new Date() : null,
      },
    });
    await writeActivity(tx, { issueId: created.id, actorId: actor.id, actorName: actor.name, action: "ISSUE_CREATED", newValue: input.title });
    const label = formatIssueKey(updated.key, number);
    for (const admin of admins) {
      if (admin.id === input.assigneeId) continue; // they get the "Assigned" notification below
      await notify(tx, { userId: admin.id, type: "ISSUE_CREATED", issueId: created.id, title: `New issue ${label}`, body: `${company.name}: ${input.title}` });
    }
    if (input.assigneeId) {
      await tx.assignment.create({
        data: { issueId: created.id, actorId: actor.id, actorName: actor.name, toUserId: input.assigneeId },
      });
      await notifyParticipants(tx, { ...created, company: { key: updated.key }, escalatedToId: null }, actor.id, {
        type: "ASSIGNED",
        title: `Assigned ${formatIssueKey(updated.key, number)}`,
        body: input.title,
        also: [input.assigneeId],
      });
    }
    return created.id;
  });
  return getIssue(issueId, actor);
}

export async function updateIssue(actor: Actor, issueId: string, body: unknown) {
  const input = parseBody(issuePatchSchema, body);
  const current = await assertIssue(issueId, actor);
  if (input.updatedAt && current.updatedAt.toISOString() !== input.updatedAt) {
    throw conflict("This issue was updated by someone else. Refresh and try again.");
  }
  if (current.archivedAt && input.archived !== false) {
    throw new AppError(400, "VALIDATION_ERROR", "Restore the issue before editing it");
  }
  const editingFields = input.title != null || input.description !== undefined || input.dueDate !== undefined || input.branchId !== undefined || input.reportedAt !== undefined;
  const changingStatus = Boolean(input.status && input.status !== current.status);
  const changingPriority = Boolean(input.priority && input.priority !== current.priority);
  const archiving = input.archived != null && Boolean(current.archivedAt) !== input.archived;
  if (editingFields && !canEditIssue(actor, current)) throw new AppError(403, "FORBIDDEN", "You do not have permission to edit this issue");
  if ((changingStatus || changingPriority) && !canChangeStatus(actor, current)) {
    throw new AppError(403, "FORBIDDEN", "Only an administrator or the current assignee can change status or priority");
  }
  if (archiving) assertCan(actor, "issue.archive");
  if (changingStatus) assertTransition(current.status, input.status as IssueStatus);
  const branch = input.branchId !== undefined ? await assertBranchForCompany(prisma, current.companyId, input.branchId) : undefined;
  const reportedAt = input.reportedAt !== undefined ? await reportedAtFrom(input.reportedAt) : undefined;
  const timeZone = reportedAt ? await orgTimeZone() : "UTC";

  await prisma.$transaction(async (tx) => {
    const data: Prisma.IssueUpdateInput = {};
    const changes: { action: string; field: string; oldValue: string | null; newValue: string | null }[] = [];
    if (input.title != null && input.title !== current.title) {
      data.title = input.title;
      changes.push({ action: "TITLE_CHANGED", field: "title", oldValue: current.title, newValue: input.title });
    }
    if (input.description !== undefined && (input.description || "") !== (current.description || "")) {
      data.description = input.description;
      changes.push({ action: "DESCRIPTION_CHANGED", field: "description", oldValue: current.description, newValue: input.description || "" });
    }
    if (input.priority && input.priority !== current.priority) {
      data.priority = input.priority;
      changes.push({ action: "PRIORITY_CHANGED", field: "priority", oldValue: PRIORITY_LABEL[current.priority], newValue: PRIORITY_LABEL[input.priority] });
    }
    if (input.dueDate !== undefined && input.dueDate !== dateLabel(current.dueDate)) {
      data.dueDate = asDate(input.dueDate);
      changes.push({ action: "DUE_DATE_CHANGED", field: "dueDate", oldValue: dateLabel(current.dueDate), newValue: input.dueDate });
    }
    if (branch !== undefined && (branch?.id ?? null) !== current.branchId) {
      data.branch = branch ? { connect: { id: branch.id } } : { disconnect: true };
      changes.push({ action: "BRANCH_CHANGED", field: "branch", oldValue: current.branch?.code ?? null, newValue: branch?.code ?? null });
    }
    if (reportedAt && reportedAt.getTime() !== current.reportedAt.getTime()) {
      data.reportedAt = reportedAt;
      changes.push({ action: "REPORTED_AT_CHANGED", field: "reportedAt", oldValue: localDateTime(current.reportedAt, timeZone), newValue: localDateTime(reportedAt, timeZone) });
    }
    if (archiving) {
      data.archivedAt = input.archived ? new Date() : null;
      changes.push({ action: input.archived ? "ARCHIVED" : "RESTORED", field: "archived", oldValue: null, newValue: null });
    }
    if (changingStatus && input.status) {
      data.status = input.status;
      data.closedAt = input.status === "CLOSED" ? new Date() : null;
      changes.push({ action: "STATUS_CHANGED", field: "status", oldValue: STATUS_LABEL[current.status], newValue: STATUS_LABEL[input.status] });
    }
    if (Object.keys(data).length > 0) await tx.issue.update({ where: { id: current.id }, data });
    for (const change of changes) {
      await writeActivity(tx, { issueId: current.id, actorId: actor.id, actorName: actor.name, ...change });
    }
    const label = formatIssueKey(current.company.key, current.number);
    if (changingPriority) {
      await notifyParticipants(tx, current, actor.id, {
        type: "PRIORITY_CHANGED",
        title: `${label} priority changed`,
        body: `${PRIORITY_LABEL[current.priority]} → ${PRIORITY_LABEL[input.priority || current.priority]}`,
      });
    }
    if (changingStatus && input.status) {
      const type = input.status === "CLOSED" ? "CLOSED" : current.status === "CLOSED" ? "REOPENED" : "STATUS_CHANGED";
      await notifyParticipants(tx, current, actor.id, {
        type,
        title: `${label} ${type === "CLOSED" ? "closed" : type === "REOPENED" ? "reopened" : "status changed"}`,
        body: `${STATUS_LABEL[current.status]} → ${STATUS_LABEL[input.status]}`,
      });
    }
  });
  return getIssue(issueId, actor);
}

export function serializeCard(issue: ListRow): IssueCard {
  return {
    id: issue.id,
    key: formatIssueKey(issue.company.key, issue.number),
    number: issue.number,
    title: issue.title,
    description: issue.description || "",
    status: issue.status,
    priority: issue.priority,
    dueDate: dateLabel(issue.dueDate),
    closedAt: issue.closedAt?.toISOString() ?? null,
    updatedAt: issue.updatedAt.toISOString(),
    createdAt: issue.createdAt.toISOString(),
    reportedAt: issue.reportedAt.toISOString(),
    archivedAt: issue.archivedAt?.toISOString() ?? null,
    company: issue.company,
    branch: issue.branch,
    assigneeId: issue.assigneeId,
    assignee: issue.assignee,
    reporterId: issue.reporterId,
    reporter: issue.reporter ?? { id: issue.reporterId || "", name: issue.reporterName || "Removed" },
    escalatedTo: issue.escalatedTo,
  };
}

export async function deleteIssue(actor: Actor, issueId: string) {
  assertCan(actor, "issue.archive");
  const current = await assertIssue(issueId, actor);
  const key = formatIssueKey(current.company.key, current.number);
  const files = await prisma.attachment.findMany({ where: { issueId: current.id }, select: { storedName: true } });
  await prisma.$transaction(async (tx) => {
    await tx.comment.deleteMany({ where: { issueId: current.id } });
    await tx.activityLog.deleteMany({ where: { issueId: current.id } });
    await tx.assignment.deleteMany({ where: { issueId: current.id } });
    await tx.escalation.deleteMany({ where: { issueId: current.id } });
    await tx.attachment.deleteMany({ where: { issueId: current.id } });
    await tx.issue.delete({ where: { id: current.id } });
  });
  await Promise.all(files.map((file) => fs.unlink(storedPath(file.storedName)).catch(() => undefined)));
  await audit(actor.id, "issue.delete", "issue", issueId, key);
  return { deleted: true, key };
}

/** "Reported on" from the form, read in the organisation timezone. Not in the future (a minute of clock skew is allowed). */
async function reportedAtFrom(value: string | null | undefined) {
  if (!value) return null;
  const date = parseDateTimeInZone(value, await orgTimeZone());
  if (!date) throw new AppError(400, "VALIDATION_ERROR", "Enter the reported date and time as YYYY-MM-DD HH:mm");
  if (date.getTime() > Date.now() + 60_000) throw new AppError(400, "VALIDATION_ERROR", "The reported date cannot be in the future");
  return date;
}

function asDate(value: string | null | undefined) {
  if (!value) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function dateLabel(value: Date | null) {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}
