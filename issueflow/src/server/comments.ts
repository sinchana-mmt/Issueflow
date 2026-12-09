import { formatIssueKey } from "@/lib/keys";
import { AppError, forbidden } from "@/lib/errors";
import { can, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { commentSchema, parseBody } from "@/lib/validators";
import { assertCan, assertIssue, writeActivity } from "@/server/access";
import { findMentions, notify } from "@/server/notifications";
import { notifyParticipants } from "@/server/participants";

export async function addComment(actor: Actor, issueId: string, body: unknown) {
  assertCan(actor, "comment.create");
  const issue = await assertIssue(issueId, actor);
  if (issue.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Archived issues do not accept comments");
  const input = parseBody(commentSchema, body);
  const key = formatIssueKey(issue.company.key, issue.number);
  // Staff comments are staff-only unless the author chose to share the reply with
  // the customer. A shared reply is what a customer sees through a share link.
  const internal = input.internal !== false;
  await prisma.$transaction(async (tx) => {
    await tx.comment.create({ data: { issueId: issue.id, authorId: actor.id, authorName: actor.name, body: input.body, internal } });
    await writeActivity(tx, { issueId: issue.id, actorId: actor.id, actorName: actor.name, action: "COMMENT_ADDED", newValue: input.body });
    await notifyParticipants(tx, issue, actor.id, { type: "COMMENT", title: `${actor.name} commented on ${key}`, body: input.body });
    const people = await tx.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true } });
    const mentioned = findMentions(input.body, people).filter((person) => person.id !== actor.id);
    if (mentioned.length === 0) return;
    // Every active employee can open every issue, so any mention may notify.
    for (const person of mentioned) {
      await notify(tx, { userId: person.id, type: "MENTION", issueId: issue.id, title: `${actor.name} mentioned you on ${key}`, body: input.body });
    }
  });
  return { saved: true };
}

export async function deleteComment(actor: Actor, commentId: string) {
  const comment = await prisma.comment.findUnique({ where: { id: commentId } });
  if (!comment) throw new AppError(404, "NOT_FOUND", "Comment not found");
  await assertIssue(comment.issueId, actor);
  const own = comment.authorId === actor.id;
  if (!own && !can(actor, "comment.delete")) throw forbidden();
  await prisma.$transaction(async (tx) => {
    await tx.comment.delete({ where: { id: comment.id } });
    await writeActivity(tx, {
      issueId: comment.issueId,
      actorId: actor.id,
      actorName: actor.name,
      action: "COMMENT_DELETED",
      oldValue: comment.body,
    });
  });
  return { deleted: true };
}
