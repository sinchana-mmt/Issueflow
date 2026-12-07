import fs from "node:fs/promises";
import path from "node:path";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { assertSafeFile } from "@/lib/files";
import { runtimeEnv } from "@/lib/env";
import { formatIssueKey } from "@/lib/keys";
import { can, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { assertCan, assertCompanyAccess, assertIssue, isIssueParticipant, writeActivity } from "@/server/access";

function rootDir() {
  return path.resolve(runtimeEnv.attachmentDir());
}

export function storedPath(storedName: string) {
  const full = path.resolve(rootDir(), storedName);
  const relative = path.relative(rootDir(), full);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid file path");
  }
  return full;
}

export async function saveAttachment(actor: Actor, issueId: string, file: File, shareable = false) {
  assertCan(actor, "attachment.upload");
  const issue = await assertIssue(issueId, actor);
  if (issue.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Archived issues do not accept files");
  return storeFile(issue.id, file, { uploadedById: actor.id, uploadedByName: actor.name, actorId: actor.id, actorName: actor.name, shareable });
}

/** Staff download: only for people who can open the attachment's issue. Anyone else gets the same 404 as a missing file. */
export async function readAttachmentForActor(actor: Actor, attachmentId: string) {
  const file = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: { issue: { select: { companyId: true, assigneeId: true, reporterId: true, escalatedToId: true } } },
  });
  if (!file) throw notFound("Attachment not found");
  if (!isIssueParticipant(actor, file.issue)) await assertCompanyAccess(actor, file.issue.companyId);
  const bytes = await fs.readFile(storedPath(file.storedName));
  return { file, bytes };
}

/** Customer download through a share link: only attachments staff marked shareable (or the customer uploaded) on non-archived issues of the link's company. */
export async function readAttachmentForShare(companyId: string, attachmentId: string) {
  const file = await prisma.attachment.findFirst({
    where: { id: attachmentId, shareable: true, issue: { companyId, archivedAt: null } },
  });
  if (!file) throw notFound("Attachment not found");
  const bytes = await fs.readFile(storedPath(file.storedName));
  return { file, bytes };
}

export async function deleteAttachment(actor: Actor, attachmentId: string) {
  const file = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (!file) throw notFound("Attachment not found");
  await assertIssue(file.issueId, actor);
  if (file.uploadedById !== actor.id && !can(actor, "attachment.delete")) throw forbidden();
  await prisma.$transaction(async (tx) => {
    await tx.attachment.delete({ where: { id: file.id } });
    await writeActivity(tx, {
      issueId: file.issueId,
      actorId: actor.id,
      actorName: actor.name,
      action: "ATTACHMENT_DELETED",
      oldValue: file.fileName,
    });
  });
  await fs.unlink(storedPath(file.storedName)).catch(() => undefined);
  return { deleted: true };
}

const MB = 1024 * 1024;

/**
 * COMPANY_STORAGE_LIMIT_MB caps the total size of one company's attachments
 * (staff and customer uploads together). Unset means unlimited. The 20 MB
 * per-file limit in lib/files.ts applies either way.
 */
export async function assertCompanyStorage(issueId: string, incomingBytes: number) {
  const limit = runtimeEnv.companyStorageLimitBytes();
  if (!limit) return;
  const issue = await prisma.issue.findUnique({ where: { id: issueId }, select: { companyId: true } });
  if (!issue) throw notFound("Issue not found");
  const used = await prisma.attachment.aggregate({ where: { issue: { companyId: issue.companyId } }, _sum: { sizeBytes: true } });
  const usedBytes = used._sum.sizeBytes ?? 0;
  if (usedBytes + incomingBytes > limit) {
    throw new AppError(
      400,
      "STORAGE_LIMIT",
      `File storage for this company is full: ${(usedBytes / MB).toFixed(1)} MB of ${(limit / MB).toFixed(0)} MB used. Delete old attachments or ask an administrator to raise the limit.`,
    );
  }
}

export async function storeFile(
  issueId: string,
  file: File,
  owner: { uploadedById?: string | null; uploadedByName: string; actorId?: string | null; actorName: string; shareLinkId?: string; shareable?: boolean },
) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const safe = assertSafeFile(file.name, file.type || "application/octet-stream", bytes);
  await assertCompanyStorage(issueId, bytes.byteLength);
  const storedName = `${crypto.randomUUID()}.${safe.extension}`;
  await fs.mkdir(rootDir(), { recursive: true });
  await fs.writeFile(storedPath(storedName), bytes);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.attachment.create({
        data: {
          issueId,
          fileName: safe.fileName,
          storedName,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: bytes.byteLength,
          uploadedById: owner.uploadedById || null,
          uploadedByName: owner.uploadedByName,
          shareLinkId: owner.shareLinkId,
          shareable: owner.shareable ?? false,
        },
      });
      await writeActivity(tx, {
        issueId,
        actorId: owner.actorId,
        actorName: owner.actorName,
        action: "ATTACHMENT_UPLOADED",
        newValue: safe.fileName,
      });
    });
  } catch (error) {
    await fs.unlink(storedPath(storedName)).catch(() => undefined);
    throw error;
  }
  const issue = await prisma.issue.findUnique({ where: { id: issueId }, include: { company: { select: { key: true } } } });
  return { saved: true, key: issue ? formatIssueKey(issue.company.key, issue.number) : "" };
}
