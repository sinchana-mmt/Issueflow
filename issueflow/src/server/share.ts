import { AppError, forbidden } from "@/lib/errors";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { hashShareToken, newShareToken } from "@/lib/share-token";
import type { SharePermission } from "@/lib/constants";
import { commentSchema, parseBody, shareCreateSchema } from "@/lib/validators";
import { assertCan, assertCompany, audit, writeActivity } from "@/server/access";
import { storeFile } from "@/server/attachments";
import { notifyParticipants } from "@/server/participants";

export async function createShareLink(actor: Actor, companyId: string, body: unknown) {
  assertCan(actor, "share.manage");
  const company = await assertCompany(companyId);
  const input = parseBody(shareCreateSchema, body);
  const token = newShareToken();
  const link = await prisma.shareLink.create({
    data: {
      companyId: company.id,
      tokenHash: hashShareToken(token),
      permission: input.permission,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      createdById: actor.id,
    },
  });
  await audit(actor.id, "share.create", "shareLink", link.id, `${company.key} ${input.permission}`);
  return { id: link.id, token, permission: link.permission, expiresAt: link.expiresAt?.toISOString() ?? null };
}

export async function revokeShareLink(actor: Actor, linkId: string) {
  assertCan(actor, "share.manage");
  const link = await prisma.shareLink.findUnique({ where: { id: linkId } });
  if (!link) throw new AppError(404, "NOT_FOUND", "Share link not found");
  await prisma.shareLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
  await audit(actor.id, "share.revoke", "shareLink", link.id, link.companyId);
  return { revoked: true };
}

export async function resolveShareLink(token: string) {
  const link = await prisma.shareLink.findUnique({
    where: { tokenHash: hashShareToken(token) },
    include: { company: true },
  });
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt.getTime() < Date.now())) {
    throw forbidden("This link is no longer valid");
  }
  return link;
}

export async function shareIssueList(token: string) {
  const link = await resolveShareLink(token);
  const issues = await prisma.issue.findMany({
    where: { companyId: link.companyId, archivedAt: null },
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: { id: true, number: true, title: true, status: true, priority: true, updatedAt: true, company: { select: { key: true, name: true } } },
  });
  return {
    company: { name: link.company.name, key: link.company.key },
    permission: link.permission,
    issues: issues.map((issue) => ({
      id: issue.id,
      key: formatIssueKey(issue.company.key, issue.number),
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
      updatedAt: issue.updatedAt.toISOString(),
    })),
  };
}

export async function shareIssue(token: string, issueId: string) {
  const link = await resolveShareLink(token);
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, companyId: link.companyId },
    include: {
      company: { select: { key: true, name: true } },
      assignee: { select: { name: true } },
      comments: { where: { internal: false }, orderBy: { createdAt: "asc" } },
      attachments: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!issue) throw new AppError(404, "NOT_FOUND", "Issue not found");
  return {
    permission: link.permission,
    company: issue.company,
    issue: {
      id: issue.id,
      key: formatIssueKey(issue.company.key, issue.number),
      title: issue.title,
      description: issue.description || "",
      status: issue.status,
      priority: issue.priority,
      assignee: issue.assignee?.name || "Unassigned",
      updatedAt: issue.updatedAt.toISOString(),
      comments: issue.comments.map((comment) => ({
        id: comment.id,
        authorName: comment.authorName,
        body: comment.body,
        createdAt: comment.createdAt.toISOString(),
        // A reply written by the team, as opposed to a comment the customer sent in.
        fromTeam: !comment.shareLinkId,
      })),
      attachments: issue.attachments.map((file) => ({ id: file.id, fileName: file.fileName, sizeBytes: file.sizeBytes, mimeType: file.mimeType, uploadedByName: file.uploadedByName, createdAt: file.createdAt.toISOString() })),
    },
  };
}

function allow(permission: SharePermission, needed: SharePermission) {
  const rank = { READ: 1, COMMENT: 2, UPLOAD: 3 };
  return rank[permission] >= rank[needed];
}

export async function shareComment(token: string, issueId: string, body: unknown) {
  const link = await resolveShareLink(token);
  if (!allow(link.permission, "COMMENT")) throw forbidden("This link cannot add comments");
  const issue = await prisma.issue.findFirst({ where: { id: issueId, companyId: link.companyId }, include: { company: { select: { key: true } } } });
  if (!issue || issue.archivedAt) throw new AppError(404, "NOT_FOUND", "Issue not found");
  const input = parseBody(commentSchema, body);
  const authorName = input.authorName || "Customer";
  await prisma.$transaction(async (tx) => {
    await tx.comment.create({ data: { issueId: issue.id, authorName, body: input.body, shareLinkId: link.id, internal: false } });
    await writeActivity(tx, { issueId: issue.id, actorName: authorName, action: "COMMENT_ADDED", newValue: input.body });
    await notifyParticipants(tx, issue, null, { type: "COMMENT", title: `${authorName} commented on ${formatIssueKey(issue.company.key, issue.number)}`, body: input.body });
  });
  return { saved: true };
}

export async function shareUpload(token: string, issueId: string, file: File, authorName: string) {
  const link = await resolveShareLink(token);
  if (!allow(link.permission, "UPLOAD")) throw forbidden("This link cannot upload files");
  const issue = await prisma.issue.findFirst({ where: { id: issueId, companyId: link.companyId } });
  if (!issue || issue.archivedAt) throw new AppError(404, "NOT_FOUND", "Issue not found");
  const name = authorName.trim().slice(0, 80) || "Customer";
  return storeFile(issue.id, file, { uploadedByName: name, actorName: name, shareLinkId: link.id });
}
