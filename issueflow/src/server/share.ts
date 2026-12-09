import { cookies } from "next/headers";
import { AppError, forbidden } from "@/lib/errors";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { hashShareToken, newShareToken } from "@/lib/share-token";
import { accessCodeFingerprint, hashAccessCode, newAccessCode, verifyAccessCode } from "@/lib/share-code";
import { shareCookieName, signRecipientCookie, verifyRecipientCookie } from "@/lib/share-recipient";
import type { SharePermission } from "@/lib/constants";
import { commentSchema, parseBody, shareCreateSchema, shareVerifySchema } from "@/lib/validators";
import { assertCan, assertCompany, audit, writeActivity } from "@/server/access";
import { readAttachmentForShare, storeFile } from "@/server/attachments";
import { notifyParticipants } from "@/server/participants";

export async function createShareLink(actor: Actor, companyId: string, body: unknown) {
  assertCan(actor, "share.manage");
  const company = await assertCompany(companyId);
  const input = parseBody(shareCreateSchema, body);
  const token = newShareToken();
  // Shown to staff once, here, so they can pass it to the customer separately from the link.
  const accessCode = input.accessCode ? newAccessCode() : null;
  const link = await prisma.shareLink.create({
    data: {
      companyId: company.id,
      tokenHash: hashShareToken(token),
      permission: input.permission,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      createdById: actor.id,
      accessCodeHash: accessCode ? hashAccessCode(accessCode) : null,
      recipients: input.recipients?.length ? { create: input.recipients.map((email) => ({ email })) } : undefined,
    },
  });
  const flags = [input.recipients?.length ? `${input.recipients.length} recipients` : "", accessCode ? "access code" : ""].filter(Boolean).join(", ");
  await audit(actor.id, "share.create", "shareLink", link.id, `${company.key} ${input.permission}${flags ? ` (${flags})` : ""}`);
  return { id: link.id, token, accessCode, permission: link.permission, expiresAt: link.expiresAt?.toISOString() ?? null };
}

export async function revokeShareLink(actor: Actor, linkId: string) {
  assertCan(actor, "share.manage");
  const link = await prisma.shareLink.findUnique({ where: { id: linkId } });
  if (!link) throw new AppError(404, "NOT_FOUND", "Share link not found");
  await prisma.shareLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } });
  await audit(actor.id, "share.revoke", "shareLink", link.id, link.companyId);
  return { revoked: true };
}

export async function addShareRecipient(actor: Actor, shareLinkId: string, email: string) {
  assertCan(actor, "share.manage");
  const link = await prisma.shareLink.findUnique({ where: { id: shareLinkId } });
  if (!link) throw new AppError(404, "NOT_FOUND", "Share link not found");
  const clean = email.trim().toLowerCase();
  const recipient = await prisma.shareLinkRecipient.upsert({
    where: { shareLinkId_email: { shareLinkId, email: clean } },
    update: {},
    create: { shareLinkId, email: clean },
  });
  await audit(actor.id, "share.recipient.add", "shareLink", link.id, clean);
  return { id: recipient.id, email: recipient.email };
}

export async function removeShareRecipient(actor: Actor, shareLinkId: string, recipientId: string) {
  assertCan(actor, "share.manage");
  const recipient = await prisma.shareLinkRecipient.findFirst({ where: { id: recipientId, shareLinkId } });
  if (!recipient) throw new AppError(404, "NOT_FOUND", "Recipient not found");
  await prisma.shareLinkRecipient.delete({ where: { id: recipient.id } });
  await audit(actor.id, "share.recipient.remove", "shareLink", shareLinkId, recipient.email);
  return { removed: true };
}

export async function resolveShareLink(token: string) {
  const link = await prisma.shareLink.findUnique({
    where: { tokenHash: hashShareToken(token) },
    include: { company: true, recipients: { select: { email: true } } },
  });
  // An archived company's links stop working (without being revoked, so
  // un-archiving the company restores them).
  if (!link || link.revokedAt || link.company.archivedAt || (link.expiresAt && link.expiresAt.getTime() < Date.now())) {
    throw forbidden("This link is no longer valid");
  }
  return link;
}

type ResolvedShareLink = Awaited<ReturnType<typeof resolveShareLink>>;
export type ShareAccess = ResolvedShareLink & { verifiedEmail: string | null };
export type ShareGate = { needsEmail: boolean; needsCode: boolean };

function gateOf(link: ResolvedShareLink): ShareGate {
  return { needsEmail: link.recipients.length > 0, needsCode: Boolean(link.accessCodeHash) };
}

/**
 * The gate every visitor-facing share route goes through. A link with neither
 * recipients nor an access code is open to anyone holding the URL. Otherwise
 * the visitor must already have passed the gate (POST /api/share/[token]/verify,
 * see verifyShareVisitor below), which leaves a signed cookie. When the link
 * has recipients, `verifiedEmail` is the address they proved.
 */
export async function assertShareAccess(token: string): Promise<ShareAccess> {
  const link = await resolveShareLink(token);
  const gate = gateOf(link);
  if (!gate.needsEmail && !gate.needsCode) return { ...link, verifiedEmail: null };
  const store = await cookies();
  const cookieValue = store.get(shareCookieName(link.tokenHash))?.value;
  const email = verifyRecipientCookie(cookieValue, link.tokenHash, accessCodeFingerprint(link.accessCodeHash));
  const emailOk = !gate.needsEmail || (email !== null && link.recipients.some((recipient) => recipient.email === email));
  if (email === null || !emailOk) throw new AppError(401, "RECIPIENT_REQUIRED", "Enter your details to continue");
  return { ...link, verifiedEmail: gate.needsEmail ? email : null };
}

/** What the gate form must ask for. Safe to show to anyone holding a valid link. */
export async function shareGate(token: string): Promise<ShareGate> {
  return gateOf(await resolveShareLink(token));
}

/** Loads share content, turning "needs the gate" and "not found" into values so pages can render them outside a try/catch. */
export async function withShareGate<T>(token: string, load: () => Promise<T>): Promise<{ data: T } | { gate: ShareGate } | { missing: true }> {
  try {
    return { data: await load() };
  } catch (error) {
    if (error instanceof AppError && error.code === "RECIPIENT_REQUIRED") return { gate: await shareGate(token) };
    return { missing: true };
  }
}

export async function verifyShareVisitor(token: string, body: unknown) {
  const link = await resolveShareLink(token);
  const gate = gateOf(link);
  const input = parseBody(shareVerifySchema, body);
  const email = (input.email || "").trim().toLowerCase();
  const emailOk = !gate.needsEmail || link.recipients.some((recipient) => recipient.email === email);
  const codeOk = !gate.needsCode || (Boolean(input.code) && verifyAccessCode(input.code as string, link.accessCodeHash as string));
  // One message for every failure, so it does not reveal which email or code was close.
  if (!emailOk || !codeOk) throw forbidden("Those details do not match this link. Check them with whoever shared it with you.");
  return {
    cookieName: shareCookieName(link.tokenHash),
    cookieValue: signRecipientCookie(link.tokenHash, gate.needsEmail ? email : "", accessCodeFingerprint(link.accessCodeHash)),
  };
}

export async function shareIssueList(token: string) {
  const link = await assertShareAccess(token);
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
  const link = await assertShareAccess(token);
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, companyId: link.companyId, archivedAt: null },
    include: {
      company: { select: { key: true, name: true } },
      assignee: { select: { name: true } },
      comments: { where: { internal: false }, orderBy: { createdAt: "asc" } },
      attachments: { where: { shareable: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!issue) throw new AppError(404, "NOT_FOUND", "Issue not found");
  return {
    permission: link.permission,
    // A link restricted to named people records their verified email, so it does not ask for a name.
    askName: !link.verifiedEmail,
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

export async function shareAttachment(token: string, attachmentId: string) {
  const link = await assertShareAccess(token);
  return readAttachmentForShare(link.companyId, attachmentId);
}

function allow(permission: SharePermission, needed: SharePermission) {
  const rank = { READ: 1, COMMENT: 2, UPLOAD: 3 };
  return rank[permission] >= rank[needed];
}

// A link restricted to named people records who they proved to be, not what they typed.
function visitorName(link: ShareAccess, typed: string | undefined) {
  if (link.verifiedEmail) return link.verifiedEmail;
  return (typed || "").trim().slice(0, 80) || "Customer";
}

export async function shareComment(token: string, issueId: string, body: unknown) {
  const link = await assertShareAccess(token);
  if (!allow(link.permission, "COMMENT")) throw forbidden("This link cannot add comments");
  const issue = await prisma.issue.findFirst({ where: { id: issueId, companyId: link.companyId }, include: { company: { select: { key: true } } } });
  if (!issue || issue.archivedAt) throw new AppError(404, "NOT_FOUND", "Issue not found");
  const input = parseBody(commentSchema, body);
  const authorName = visitorName(link, input.authorName);
  await prisma.$transaction(async (tx) => {
    await tx.comment.create({ data: { issueId: issue.id, authorName, body: input.body, shareLinkId: link.id, internal: false } });
    await writeActivity(tx, { issueId: issue.id, actorName: authorName, action: "COMMENT_ADDED", newValue: input.body });
    await notifyParticipants(tx, issue, null, { type: "COMMENT", title: `${authorName} commented on ${formatIssueKey(issue.company.key, issue.number)}`, body: input.body });
  });
  return { saved: true };
}

export async function shareUpload(token: string, issueId: string, file: File, authorName: string) {
  const link = await assertShareAccess(token);
  if (!allow(link.permission, "UPLOAD")) throw forbidden("This link cannot upload files");
  const issue = await prisma.issue.findFirst({ where: { id: issueId, companyId: link.companyId } });
  if (!issue || issue.archivedAt) throw new AppError(404, "NOT_FOUND", "Issue not found");
  const name = visitorName(link, authorName);
  return storeFile(issue.id, file, { uploadedByName: name, actorName: name, shareLinkId: link.id, shareable: true });
}
