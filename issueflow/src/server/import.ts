import { randomUUID } from "node:crypto";
import { AppError } from "@/lib/errors";
import { MAX_IMPORT_BYTES, parseIssueWorkbook } from "@/lib/issue-import";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { assertCan, assertCompany, audit } from "@/server/access";

const PREVIEW_ROWS = 100;

export async function importIssues(actor: Actor, companyId: string, file: File, dryRun: boolean) {
  assertCan(actor, "issue.import");
  const company = await assertCompany(companyId, actor);
  if (company.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Archived companies cannot receive new issues");
  if (!/\.xlsx$/i.test(file.name)) throw new AppError(400, "VALIDATION_ERROR", "Upload an .xlsx Excel file");
  if (file.size === 0 || file.size > MAX_IMPORT_BYTES) {
    throw new AppError(400, "VALIDATION_ERROR", `The file must be between 1 byte and ${MAX_IMPORT_BYTES / 1024 / 1024} MB`);
  }

  const drafts = await parseIssueWorkbook(Buffer.from(await file.arrayBuffer()));

  // Re-importing the same sheet must not duplicate: same company, title and reported date means already imported.
  const existing = await prisma.issue.findMany({
    where: { companyId: company.id, title: { in: [...new Set(drafts.map((draft) => draft.title))] } },
    select: { title: true, createdAt: true },
  });
  const seen = new Set(existing.map((issue) => `${issue.title}|${issue.createdAt.toISOString()}`));
  const isDuplicate = (draft: (typeof drafts)[number]) => draft.createdAt !== null && seen.has(`${draft.title}|${draft.createdAt.toISOString()}`);
  const fresh = drafts.filter((draft) => !isDuplicate(draft));

  let firstNumber = company.nextIssueNumber;
  if (!dryRun && fresh.length > 0) {
    firstNumber = await prisma.$transaction(async (tx) => {
      const updated = await tx.company.update({
        where: { id: company.id },
        data: { nextIssueNumber: { increment: fresh.length } },
        select: { nextIssueNumber: true },
      });
      const first = updated.nextIssueNumber - fresh.length;
      const rows = fresh.map((draft, index) => ({
        id: randomUUID(),
        companyId: company.id,
        number: first + index,
        title: draft.title,
        description: draft.description,
        status: draft.status,
        priority: draft.priority,
        reporterId: actor.id,
        reporterName: actor.name,
        createdAt: draft.createdAt ?? undefined,
        closedAt: draft.status === "CLOSED" ? (draft.createdAt ?? new Date()) : null,
      }));
      await tx.issue.createMany({ data: rows });
      await tx.activityLog.createMany({
        data: rows.map((row) => ({
          issueId: row.id,
          actorId: actor.id,
          actorName: actor.name,
          action: "ISSUE_CREATED",
          newValue: row.title,
          createdAt: row.createdAt,
        })),
      });
      return first;
    }, { timeout: 60_000, maxWait: 10_000 });
    await audit(actor.id, "issue.import", "company", company.id, `${fresh.length} issues from ${file.name}`);
  }

  const freshIndex = new Map(fresh.map((draft, index) => [draft.row, index]));
  return {
    dryRun,
    total: drafts.length,
    imported: dryRun ? 0 : fresh.length,
    willImport: fresh.length,
    duplicates: drafts.length - fresh.length,
    warningCount: drafts.reduce((sum, draft) => sum + draft.warnings.length, 0),
    rows: drafts.slice(0, PREVIEW_ROWS).map((draft) => ({
      row: draft.row,
      key: freshIndex.has(draft.row) ? formatIssueKey(company.key, firstNumber + (freshIndex.get(draft.row) as number)) : null,
      title: draft.title,
      status: draft.status,
      priority: draft.priority,
      createdAt: draft.createdAt ? draft.createdAt.toISOString().slice(0, 10) : null,
      duplicate: !freshIndex.has(draft.row),
      warnings: draft.warnings,
    })),
    truncated: drafts.length > PREVIEW_ROWS,
  };
}
