import { randomUUID } from "node:crypto";
import { AppError } from "@/lib/errors";
import { MAX_IMPORT_BYTES, parseIssueWorkbook, type ImportDraft } from "@/lib/issue-import";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { localDate } from "@/lib/timezone";
import { assertCan, assertCompany, audit } from "@/server/access";
import { branchCodeFrom } from "@/server/branches";
import { notify } from "@/server/notifications";
import { orgTimeZone } from "@/server/settings";

const PREVIEW_ROWS = 100;

type BranchRow = { id: string; code: string; name: string; archivedAt: Date | null };

export type ImportOptions = { dryRun: boolean; createMissingBranches?: boolean };

/**
 * The company an import goes into. The form sends the company id; scripts and
 * API callers may send the customer reference (compId) instead.
 */
async function resolveCompany(actor: Actor, companyRef: string) {
  const ref = companyRef.trim();
  if (!ref) throw new AppError(400, "VALIDATION_ERROR", "Choose a company to import into");
  const byCompId = await prisma.company.findUnique({ where: { compId: ref.toUpperCase() }, select: { id: true } });
  return assertCompany(byCompId?.id ?? ref, actor);
}

/**
 * Matches the Branch text of a row against the company's branches, by code
 * ("K-01", "k01" and "K 01" are the same) or by name. Returns the branch, a
 * code to create, or nothing, plus a warning when the row's branch is not used.
 */
export function matchBranch(text: string, branches: BranchRow[], createMissing: boolean) {
  const value = text.trim();
  if (!value) return {};
  const code = branchCodeFrom(value);
  const squash = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const found = branches.find((branch) => branch.code === code || squash(branch.code) === squash(value) || branch.name.toLowerCase() === value.toLowerCase());
  if (found?.archivedAt) return { warning: `Branch ${found.code} is archived; no branch set` };
  if (found) return { branch: found };
  if (createMissing && code) return { create: { code, name: value } };
  return { warning: `Unknown branch "${value}"; no branch set${code ? " (tick \"create missing branches\" to add it)" : ""}` };
}

/** Issue numbers for an import: one block starting at the company's next number, in row order. Preview and import use the same rule. */
export function allocateNumbers(first: number, count: number) {
  return Array.from({ length: count }, (_, index) => first + index);
}

/**
 * Imports every row of the sheet as a new issue. Duplicates are allowed: the
 * same problem is raised repeatedly, so nothing is skipped or flagged.
 * Rows keep their reported date in reportedAt; createdAt is the import time.
 */
export async function importIssues(actor: Actor, companyRef: string, file: File, options: ImportOptions) {
  assertCan(actor, "issue.import");
  const company = await resolveCompany(actor, companyRef);
  if (company.archivedAt) throw new AppError(400, "VALIDATION_ERROR", "Archived companies cannot receive new issues");
  if (!/\.xlsx$/i.test(file.name)) throw new AppError(400, "VALIDATION_ERROR", "Upload an .xlsx Excel file");
  if (file.size === 0 || file.size > MAX_IMPORT_BYTES) {
    throw new AppError(400, "VALIDATION_ERROR", `The file must be between 1 byte and ${MAX_IMPORT_BYTES / 1024 / 1024} MB`);
  }

  const timeZone = await orgTimeZone();
  const drafts = await parseIssueWorkbook(Buffer.from(await file.arrayBuffer()), timeZone);
  const branches = await prisma.branch.findMany({ where: { companyId: company.id }, select: { id: true, code: true, name: true, archivedAt: true } });

  const newBranches = new Map<string, string>();
  const plans = drafts.map((draft) => {
    const match = matchBranch(draft.branch, branches, Boolean(options.createMissingBranches));
    if (match.create && !newBranches.has(match.create.code)) newBranches.set(match.create.code, match.create.name);
    return {
      draft,
      branchId: match.branch?.id ?? null,
      branchCode: match.branch?.code ?? match.create?.code ?? null,
      warnings: match.warning ? [...draft.warnings, match.warning] : draft.warnings,
    };
  });

  let numbers = allocateNumbers(company.nextIssueNumber, plans.length);
  if (!options.dryRun) {
    numbers = await prisma.$transaction(async (tx) => {
      const branchIds = new Map(branches.map((branch) => [branch.code, branch.id]));
      for (const [code, name] of newBranches) {
        const created = await tx.branch.create({ data: { companyId: company.id, code, name: name.slice(0, 120) } });
        branchIds.set(code, created.id);
      }
      const updated = await tx.company.update({
        where: { id: company.id },
        data: { nextIssueNumber: { increment: plans.length } },
        select: { nextIssueNumber: true },
      });
      const allocated = allocateNumbers(updated.nextIssueNumber - plans.length, plans.length);
      const now = new Date();
      const rows = plans.map((plan, index) => issueRow(plan.draft, {
        id: randomUUID(),
        companyId: company.id,
        number: allocated[index],
        branchId: plan.branchId ?? (plan.branchCode ? branchIds.get(plan.branchCode) ?? null : null),
        actor,
        now,
      }));
      await tx.issue.createMany({ data: rows });
      await tx.comment.createMany({
        data: rows.map((row, index) => ({ issueId: row.id, authorId: actor.id, authorName: actor.name, body: plans[index].draft.note, internal: true })),
      });
      await tx.activityLog.createMany({
        data: rows.map((row) => ({ issueId: row.id, actorId: actor.id, actorName: actor.name, action: "ISSUE_CREATED", newValue: row.title })),
      });
      const admins = await tx.user.findMany({ where: { active: true, role: { in: ["ADMIN", "SUPERADMIN"] }, id: { not: actor.id } }, select: { id: true } });
      for (const admin of admins) {
        await notify(tx, {
          userId: admin.id,
          type: "ISSUE_CREATED",
          title: `${rows.length} issue${rows.length === 1 ? "" : "s"} imported into ${company.name}`,
          body: `${actor.name} imported ${file.name}`,
        });
      }
      return allocated;
    }, { timeout: 60_000, maxWait: 10_000 });
    await audit(actor.id, "issue.import", "company", company.id, `${plans.length} issues from ${file.name}`);
  }

  return {
    dryRun: options.dryRun,
    total: plans.length,
    imported: options.dryRun ? 0 : plans.length,
    willImport: plans.length,
    newBranches: [...newBranches.keys()],
    warningCount: plans.reduce((sum, plan) => sum + plan.warnings.length, 0),
    rows: plans.slice(0, PREVIEW_ROWS).map((plan, index) => ({
      row: plan.draft.row,
      key: formatIssueKey(company.key, numbers[index]),
      title: plan.draft.title,
      status: plan.draft.status,
      priority: plan.draft.priority,
      reportedAt: plan.draft.reportedAt ? localDate(plan.draft.reportedAt, timeZone) : null,
      branch: plan.branchCode,
      warnings: plan.warnings,
    })),
    truncated: plans.length > PREVIEW_ROWS,
  };
}

/** The Issue row for one sheet row. Closed rows are closed at the import time: the sheet has no closing date. */
export function issueRow(draft: ImportDraft, input: { id: string; companyId: string; number: number; branchId: string | null; actor: Actor; now: Date }) {
  return {
    id: input.id,
    companyId: input.companyId,
    branchId: input.branchId,
    number: input.number,
    title: draft.title,
    description: draft.description || null,
    status: draft.status,
    priority: draft.priority,
    reporterId: input.actor.id,
    reporterName: input.actor.name,
    reportedAt: draft.reportedAt ?? input.now,
    closedAt: draft.status === "CLOSED" ? input.now : null,
  };
}
