/**
 * One-off: customers can read an issue's description through a share link, but
 * early Excel imports wrote the contact person, solution, comments and original
 * cell text into it. This moves everything except the issue text/details into
 * one internal (staff-only) comment per issue. Safe to re-run: once moved, the
 * description no longer carries the import marker.
 *
 *   tsx scripts/move-import-notes.ts --dry-run     # counts only, writes nothing
 *   tsx scripts/move-import-notes.ts               # applies
 */
import { NOTE_MARKERS, splitImportedDescription } from "../src/lib/import-notes";
import { prisma } from "../src/lib/prisma";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const issues = await prisma.issue.findMany({
    where: { OR: NOTE_MARKERS.map((marker) => ({ description: { contains: marker } })) },
    select: { id: true, description: true },
  });
  let moved = 0;
  let notImported = 0;
  let emptied = 0;
  for (const issue of issues) {
    const split = splitImportedDescription(issue.description);
    if (!split) {
      notImported += 1;
      continue;
    }
    if (!split.description) emptied += 1;
    moved += 1;
    if (dryRun) continue;
    await prisma.$transaction(async (tx) => {
      await tx.issue.update({ where: { id: issue.id }, data: { description: split.description || null } });
      await tx.comment.create({
        data: { issueId: issue.id, authorName: "Import (moved from description)", body: split.note, internal: true },
      });
    });
  }
  console.log(`${dryRun ? "[dry-run] " : ""}Issues with an import marker: ${issues.length}`);
  console.log(`${dryRun ? "Would move" : "Moved"} notes on ${moved} issue(s) into an internal comment; ${emptied} will have an empty description.`);
  if (notImported > 0) console.log(`Skipped ${notImported} issue(s) that did not parse as imported.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
