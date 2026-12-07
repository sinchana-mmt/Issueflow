/**
 * One-off: turn separate companies into branches of one company.
 *
 *   tsx scripts/merge-companies-into-branches.ts mapping.json --dry-run
 *   tsx scripts/merge-companies-into-branches.ts mapping.json
 *
 * mapping.json: { "KAYNES": ["K01", "K09", "K20"] } (company keys, the short ID prefix).
 * Each source company becomes a branch of the target (branch code = its key).
 * All its issues, share links and access grants move to the target; issues get
 * the target's next numbers in reported-date order, and the old ID is kept in
 * the issue's activity history. The source companies are then deleted.
 * Everything runs in one transaction; --dry-run does the whole thing and rolls back.
 *
 * Also: convert "[K-01] title" tags left by older Excel imports into branches:
 *
 *   tsx scripts/merge-companies-into-branches.ts --title-tags KAYNES --dry-run
 *
 * Back up first: docker compose exec worker npm run backup
 */
import fs from "node:fs";
import { prisma } from "../src/lib/prisma";
import { branchesFromTitleTags, mergeCompaniesIntoBranches } from "../src/server/merge";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const tagIndex = args.indexOf("--title-tags");
  let result;
  if (tagIndex >= 0) {
    const companyKey = args[tagIndex + 1];
    if (!companyKey) throw new Error("Usage: --title-tags <COMPANYKEY> [--dry-run]");
    result = await branchesFromTitleTags(companyKey, { dryRun });
  } else {
    const file = args.find((arg) => !arg.startsWith("--"));
    if (!file) throw new Error("Usage: tsx scripts/merge-companies-into-branches.ts <mapping.json> [--dry-run]");
    result = await mergeCompaniesIntoBranches(JSON.parse(fs.readFileSync(file, "utf8")), { dryRun });
  }
  for (const line of result.report) console.log(`${result.dryRun ? "[dry-run] " : ""}${line}`);
  console.log(result.dryRun ? "Dry run: nothing was changed." : "Done.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
