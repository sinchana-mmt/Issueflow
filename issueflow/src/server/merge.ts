import type { Prisma } from "@prisma/client";
import { formatIssueKey } from "@/lib/keys";
import { prisma } from "@/lib/prisma";

/**
 * One-off data moves that turn separate companies (or "[K-01]" title tags)
 * into branches of one company. Used by scripts/merge-companies-into-branches.ts.
 *
 * Both run in one transaction. A dry run performs every write and then rolls
 * the transaction back, so its report is exactly what a real run would do.
 */

const ACTOR = "Merge script";

class DryRun extends Error {
  constructor(readonly report: string[]) {
    super("dry run");
  }
}

async function inTransaction(dryRun: boolean, work: (tx: Prisma.TransactionClient, report: string[]) => Promise<void>) {
  const report: string[] = [];
  try {
    await prisma.$transaction(async (tx) => {
      await work(tx, report);
      if (dryRun) throw new DryRun(report);
    }, { timeout: 300_000, maxWait: 10_000 });
  } catch (error) {
    if (error instanceof DryRun) return { dryRun: true, report: error.report };
    throw error;
  }
  return { dryRun: false, report };
}

export type MergeMapping = Record<string, string[]>;

/** Checks the mapping { "TARGETKEY": ["SOURCEKEY", ...] } before anything is touched. */
export function validateMapping(mapping: unknown): MergeMapping {
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) throw new Error('The mapping must be an object like { "KAYNES": ["K01", "K09"] }');
  const result: MergeMapping = {};
  const seen = new Set<string>();
  for (const [target, sources] of Object.entries(mapping as Record<string, unknown>)) {
    if (!Array.isArray(sources) || sources.length === 0 || !sources.every((source) => typeof source === "string" && source.trim())) {
      throw new Error(`"${target}" must map to a non-empty list of company keys`);
    }
    const targetKey = target.trim().toUpperCase();
    const sourceKeys = sources.map((source: string) => source.trim().toUpperCase());
    for (const key of sourceKeys) {
      if (key === targetKey) throw new Error(`${key} cannot be merged into itself`);
      if (seen.has(key)) throw new Error(`${key} is listed more than once`);
      seen.add(key);
    }
    result[targetKey] = sourceKeys;
  }
  for (const target of Object.keys(result)) {
    if (seen.has(target)) throw new Error(`${target} is both a target and a source`);
  }
  return result;
}

/**
 * Moves every issue, share link and access grant of each source company into
 * its target company, where the source becomes a branch (code = the source's
 * key). Issue numbers must be unique per company, so moved issues get the
 * target's next numbers in reported-date order; each gets an activity entry
 * with its old ID. The source companies are deleted afterwards.
 */
export async function mergeCompaniesIntoBranches(mappingInput: unknown, options: { dryRun: boolean }) {
  const mapping = validateMapping(mappingInput);
  return inTransaction(options.dryRun, async (tx, report) => {
    for (const [targetKey, sourceKeys] of Object.entries(mapping)) {
      const target = await tx.company.findUnique({ where: { key: targetKey } });
      if (!target) throw new Error(`Target company ${targetKey} not found`);
      let next = target.nextIssueNumber;
      for (const sourceKey of sourceKeys) {
        const source = await tx.company.findUnique({ where: { key: sourceKey } });
        if (!source) throw new Error(`Source company ${sourceKey} not found`);
        const branch = await tx.branch.upsert({
          where: { companyId_code: { companyId: target.id, code: source.key } },
          update: {},
          create: { companyId: target.id, code: source.key, name: source.name, contact: source.contact },
        });
        const issues = await tx.issue.findMany({
          where: { companyId: source.id },
          orderBy: [{ reportedAt: "asc" }, { number: "asc" }],
          select: { id: true, number: true },
        });
        const first = next;
        for (const issue of issues) {
          const number = next;
          next += 1;
          await tx.issue.update({ where: { id: issue.id }, data: { companyId: target.id, number, branchId: branch.id } });
          await tx.activityLog.create({
            data: {
              issueId: issue.id,
              actorName: ACTOR,
              action: "COMPANY_MERGED",
              field: "key",
              oldValue: formatIssueKey(source.key, issue.number),
              newValue: formatIssueKey(target.key, number),
            },
          });
        }
        const links = await tx.shareLink.updateMany({ where: { companyId: source.id }, data: { companyId: target.id } });
        const grants = await tx.companyAccess.findMany({ where: { companyId: source.id } });
        let granted = 0;
        for (const grant of grants) {
          const exists = await tx.companyAccess.findUnique({ where: { userId_companyId: { userId: grant.userId, companyId: target.id } } });
          if (exists) continue;
          await tx.companyAccess.create({ data: { userId: grant.userId, companyId: target.id, grantedById: grant.grantedById } });
          granted += 1;
        }
        await tx.companyAccess.deleteMany({ where: { companyId: source.id } });
        // Branches of the source company cannot move with it (their codes may clash); its issues now use the new branch.
        await tx.branch.deleteMany({ where: { companyId: source.id } });
        await tx.company.delete({ where: { id: source.id } });
        report.push(
          `${source.key} -> ${target.key} branch ${branch.code}: ${issues.length} issue(s)` +
            (issues.length ? ` renumbered ${formatIssueKey(target.key, first)}..${formatIssueKey(target.key, next - 1)}` : "") +
            `, ${links.count} share link(s), ${granted} new access grant(s)`,
        );
        if (links.count > 0) {
          report.push(`  WARNING: the ${links.count} share link(s) of ${source.key} now show every issue of ${target.key}. Revoke them if that is not wanted.`);
        }
      }
      await tx.company.update({ where: { id: target.id }, data: { nextIssueNumber: next } });
    }
  });
}

const TITLE_TAG = /^\[([A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*)\]\s*/;

/**
 * Older Excel imports put the site code in the title, as "[K-01] Label missing".
 * This makes each single code a branch of the company, sets it on the issue if
 * it has none, and removes the tag from the title. Titles with several codes
 * ("[K-01/K-09] ...") are left alone and counted.
 */
export async function branchesFromTitleTags(companyKey: string, options: { dryRun: boolean }) {
  return inTransaction(options.dryRun, async (tx, report) => {
    const company = await tx.company.findUnique({ where: { key: companyKey.trim().toUpperCase() } });
    if (!company) throw new Error(`Company ${companyKey} not found`);
    const issues = await tx.issue.findMany({ where: { companyId: company.id, title: { startsWith: "[" } }, select: { id: true, title: true, branchId: true } });
    const branchIds = new Map<string, string>();
    let tagged = 0;
    let several = 0;
    for (const issue of issues) {
      const match = TITLE_TAG.exec(issue.title);
      if (!match) continue;
      const codes = match[1].toUpperCase().split("/");
      if (codes.length > 1) {
        several += 1;
        continue;
      }
      const code = codes[0];
      let branchId = branchIds.get(code);
      if (!branchId) {
        const branch = await tx.branch.upsert({
          where: { companyId_code: { companyId: company.id, code } },
          update: {},
          create: { companyId: company.id, code, name: code },
        });
        branchId = branch.id;
        branchIds.set(code, branchId);
      }
      const title = issue.title.slice(match[0].length).trim() || issue.title;
      await tx.issue.update({ where: { id: issue.id }, data: { title, branchId: issue.branchId ?? branchId } });
      await tx.activityLog.create({
        data: { issueId: issue.id, actorName: ACTOR, action: "BRANCH_CHANGED", field: "branch", oldValue: issue.title, newValue: code },
      });
      tagged += 1;
    }
    report.push(`${company.key}: ${tagged} issue(s) moved to ${branchIds.size} branch(es) (${[...branchIds.keys()].sort().join(", ") || "none"})`);
    if (several > 0) report.push(`  ${several} issue(s) name several sites and were left unchanged.`);
  });
}
