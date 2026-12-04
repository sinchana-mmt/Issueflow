import { AppError } from "@/lib/errors";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { assignSchema, escalateSchema, parseBody } from "@/lib/validators";
import { assertActiveEmployee, assertCan, assertIssue, writeActivity } from "@/server/access";
import { getIssue } from "@/server/issues";
import { notifyParticipants } from "@/server/participants";

export async function assignIssue(actor: Actor, issueId: string, body: unknown) {
  assertCan(actor, "issue.assign");
  const input = parseBody(assignSchema, body);
  const current = await assertIssue(issueId, actor);
  if (current.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Restore the issue before assigning it");
  if (input.assigneeId === current.assigneeId) return getIssue(issueId, actor);
  const next = await assertActiveEmployee(input.assigneeId);
  const previousName = current.assignee?.name || "Unassigned";
  const nextName = next?.name || "Unassigned";
  await prisma.$transaction(async (tx) => {
    await tx.issue.update({
      where: { id: current.id },
      data: { assignee: input.assigneeId ? { connect: { id: input.assigneeId } } : { disconnect: true } },
    });
    await tx.assignment.create({
      data: { issueId: current.id, actorId: actor.id, actorName: actor.name, fromUserId: current.assigneeId, toUserId: input.assigneeId },
    });
    await writeActivity(tx, {
      issueId: current.id,
      actorId: actor.id,
      actorName: actor.name,
      action: "ASSIGNEE_CHANGED",
      field: "assignee",
      oldValue: previousName,
      newValue: nextName,
    });
    const key = formatIssueKey(current.company.key, current.number);
    await notifyParticipants(tx, current, actor.id, {
      type: current.assigneeId ? "REASSIGNED" : "ASSIGNED",
      title: `${key} ${current.assigneeId ? "reassigned" : "assigned"}`,
      body: `${previousName} → ${nextName}`,
      also: [input.assigneeId, current.assigneeId],
    });
  });
  return getIssue(issueId, actor);
}

export async function escalateIssue(actor: Actor, issueId: string, body: unknown) {
  assertCan(actor, "issue.escalate");
  const input = parseBody(escalateSchema, body);
  const current = await assertIssue(issueId, actor);
  if (current.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Restore the issue before escalating it");
  const target = await assertActiveEmployee(input.toUserId);
  if (!target) throw new AppError(400, "VALIDATION_ERROR", "Choose an employee to escalate to");
  if (target.id === current.escalatedToId) {
    throw new AppError(400, "VALIDATION_ERROR", "This issue is already escalated to that employee");
  }
  await prisma.$transaction(async (tx) => {
    await tx.issue.update({ where: { id: current.id }, data: { escalatedToId: target.id } });
    await tx.escalation.create({
      data: {
        issueId: current.id,
        actorId: actor.id,
        actorName: actor.name,
        fromUserId: current.escalatedToId,
        toUserId: target.id,
        toName: target.name,
        reason: input.reason,
      },
    });
    await writeActivity(tx, {
      issueId: current.id,
      actorId: actor.id,
      actorName: actor.name,
      action: "ESCALATED",
      field: "escalatedTo",
      oldValue: current.escalatedTo?.name || "Nobody",
      newValue: `${target.name}: ${input.reason}`,
    });
    const key = formatIssueKey(current.company.key, current.number);
    await notifyParticipants(tx, { ...current, escalatedToId: target.id }, actor.id, {
      type: "ESCALATED",
      title: `${key} escalated`,
      body: input.reason,
      also: [target.id],
    });
  });
  return getIssue(issueId, actor);
}
