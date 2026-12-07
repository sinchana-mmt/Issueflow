/**
 * One-off import of the legacy "issue-tracker.xlsx" (Kaynes K-01/K-09/K-20 log) into IssueFlow.
 *
 * Usage:
 *   tsx scripts/import-legacy-tracker.ts <path-to-xlsx> --dry-run
 *   tsx scripts/import-legacy-tracker.ts <path-to-xlsx>
 *
 * Mapping decisions (confirmed with the user):
 * - K-01 / K-09 / K-20 are site codes of ONE customer, not separate companies.
 *   They become a single Company ("Kaynes", compId/key = KAYNES), with the site
 *   code prefixed into each issue's title and recorded in the description.
 * - "Person contacted" has no matching Issue field (reporterId/reporterName is
 *   always the IssueFlow staff member, not a customer contact) — it goes into
 *   the description instead, per the user's instruction.
 * - Sheet "Status" (completed/Completed/Compete/In progress) maps to the
 *   IssueStatus enum; anything unrecognized falls back to OPEN and is logged.
 * - Re-running is safe: each issue's description carries a "Legacy row: N"
 *   marker (N = the physical Excel row number) and existing markers are
 *   skipped.
 */
import path from "node:path";
import ExcelJS from "exceljs";
import { prisma } from "../src/lib/prisma";

const SHEET_NAME = "Sheet1";
const COMPANY_COMP_ID = "KAYNES";
const COMPANY_KEY = "KAYNES";
const COMPANY_NAME = "Kaynes";
const REPORTER_NAME = "Legacy import";

type Row = {
  excelRow: number;
  slNo: string;
  dateRaw: string;
  dateValue: unknown;
  customerRaw: string;
  person: string;
  issueText: string;
  statusRaw: string;
  solution: string;
  comments: string;
  frequency: string;
};

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object" && v !== null && "text" in (v as Record<string, unknown>)) {
    return String((v as { text: unknown }).text ?? "").trim();
  }
  return String(v).trim();
}

function siteCodes(customerRaw: string): string[] {
  const matches = customerRaw.toUpperCase().match(/K-?\d{1,3}/g) || [];
  return [...new Set(matches.map((m) => (m.includes("-") ? m : `K-${m.slice(1)}`)))];
}

function mapStatus(statusRaw: string): "OPEN" | "IN_PROGRESS" | "CLOSED" {
  const s = statusRaw.trim().toLowerCase();
  if (!s) return "OPEN";
  if (s.includes("progress")) return "IN_PROGRESS";
  if (s.startsWith("complet") || s.startsWith("compete")) return "CLOSED";
  console.warn(`  ! unrecognized status "${statusRaw}" -> defaulting to OPEN`);
  return "OPEN";
}

// Most "Date and Time" cells are real Excel dates (ExcelJS hands those back as
// JS Date already). A handful are plain text: dd/mm/yyyy, sometimes doubled
// ("22/10/2026(1:06pm),22/10/2026(03:05pm)"), with a typo'd extra slash
// ("24//11/2026"), or prose instead of a time ("(requirements not formaly
// informed)"). Returns null when nothing date-shaped is found at all (left to
// reportedAt's own default, the import time).
function parseLegacyDate(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const dateRaw = cell(raw);
  const m = dateRaw.match(/(\d{1,2})\/+(\d{1,2})\/+(\d{4})/);
  if (!m) return null;
  const [, d, mo, y] = m;
  const time = dateRaw.match(/(\d{1,2}):(\d{2})\s*([ap]m)/i);
  let hour = 12;
  let minute = 0;
  if (time) {
    hour = Number(time[1]) % 12;
    minute = Number(time[2]);
    if (time[3].toLowerCase() === "pm") hour += 12;
  }
  const date = new Date(Number(y), Number(mo) - 1, Number(d), hour, minute);
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildTitle(sites: string[], issueText: string, slNo: string): string {
  const prefix = sites.length ? `[${sites.join("/")}] ` : "[site unknown] ";
  const body = issueText || `Legacy issue (Sl no ${slNo || "?"})`;
  return (prefix + body).slice(0, 200);
}

function buildDescription(row: Row, sites: string[]): string {
  const lines: string[] = [];
  lines.push(`**Site code(s):** ${sites.length ? sites.join(", ") : "unspecified"}`);
  if (row.person) lines.push(`**Contact person:** ${row.person}`);
  if (row.dateRaw) lines.push(`**Reported (legacy date):** ${row.dateRaw}`);
  lines.push(`**Legacy row:** ${row.excelRow}${row.slNo ? ` (Sl no ${row.slNo})` : ""}`);
  lines.push("");
  if (row.issueText) lines.push(`### Issue\n${row.issueText}`);
  if (row.solution) lines.push(`\n### Solution\n${row.solution}`);
  if (row.comments) lines.push(`\n### Comments\n${row.comments}`);
  if (row.frequency) lines.push(`\n### Frequency\n${row.frequency}`);
  return lines.join("\n").trim();
}

async function readRows(filePath: string): Promise<Row[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.getWorksheet(SHEET_NAME);
  if (!sheet) throw new Error(`Sheet "${SHEET_NAME}" not found in ${filePath}`);

  const rows: Row[] = [];
  sheet.eachRow((excelRow, rowNumber) => {
    if (rowNumber === 1) return; // header
    const values = excelRow.values as unknown[]; // 1-indexed, [0] unused
    const [, slNo, dateRaw, customerRaw, person, issueText, statusRaw, solution, comments, frequency] = values;
    const row: Row = {
      excelRow: rowNumber,
      slNo: cell(slNo),
      dateRaw: cell(dateRaw),
      dateValue: dateRaw,
      customerRaw: cell(customerRaw),
      person: cell(person),
      issueText: cell(issueText),
      statusRaw: cell(statusRaw),
      solution: cell(solution),
      comments: cell(comments),
      frequency: cell(frequency),
    };
    const isEmpty = Object.values(row).every((v, i) => i === 0 || v === "");
    if (!isEmpty) rows.push(row);
  });
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const filePathArg = args.find((a) => !a.startsWith("--"));
  if (!filePathArg) {
    console.error("Usage: tsx scripts/import-legacy-tracker.ts <path-to-xlsx> [--dry-run]");
    process.exit(1);
  }
  const filePath = path.resolve(filePathArg);

  const rows = await readRows(filePath);
  console.log(`Parsed ${rows.length} data rows from ${filePath}`);

  // Older deployments predate the access-control migration: no CompanyAccess table.
  const [{ r }] = await prisma.$queryRaw<{ r: string | null }[]>`SELECT to_regclass('public."CompanyAccess"')::text AS r`;
  const hasCompanyAccess = Boolean(r);

  if (args.includes("--flush")) {
    const counts = {
      issues: await prisma.issue.count(),
      comments: await prisma.comment.count(),
      attachments: await prisma.attachment.count(),
      companies: await prisma.company.count(),
      shareLinks: await prisma.shareLink.count(),
    };
    console.log(`FLUSH will permanently delete: ${JSON.stringify(counts)} (users/settings/audit log are kept)`);
    if (dryRun) {
      console.log("[dry-run] nothing deleted.");
    } else if (!args.includes("--yes")) {
      console.error("Refusing to flush without --yes. Take a backup first (npm run backup).");
      process.exit(1);
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.notification.deleteMany();
        await tx.comment.deleteMany();
        await tx.activityLog.deleteMany();
        await tx.attachment.deleteMany();
        await tx.assignment.deleteMany();
        await tx.escalation.deleteMany();
        await tx.issue.deleteMany();
        await tx.shareLink.deleteMany();
        if (hasCompanyAccess) await tx.companyAccess.deleteMany();
        await tx.company.deleteMany();
        await tx.adminAudit.create({
          data: { actorName: REPORTER_NAME, action: "LEGACY_FLUSH", targetType: "system", metadata: JSON.stringify(counts) },
        });
      });
      console.log("Flushed. (Attachment files on disk under /data/attachments are not removed.)");
    }
  }

  // Dry-run must not write anything, including the company itself — look it up
  // read-only and fall back to a placeholder id if it doesn't exist yet.
  const company = dryRun
    ? ((await prisma.company.findUnique({ where: { compId: COMPANY_COMP_ID } })) ?? {
        id: "(dry-run: company not yet created)",
        name: COMPANY_NAME,
        compId: COMPANY_COMP_ID,
      })
    : await prisma.company.upsert({
        where: { compId: COMPANY_COMP_ID },
        update: {},
        create: {
          compId: COMPANY_COMP_ID,
          key: COMPANY_KEY,
          name: COMPANY_NAME,
          description: "Imported from legacy Excel tracker (issue-tracker.xlsx).",
        },
      });
  console.log(`Company: ${company.name} (${company.compId}) [${dryRun ? "dry-run, nothing written" : "live"}]`);

  const existing = company.id.startsWith("(dry-run")
    ? []
    : await prisma.issue.findMany({
        where: { companyId: company.id, description: { contains: "**Legacy row:**" } },
        select: { description: true },
      });
  const alreadyImported = new Set(
    existing
      .map((e) => e.description?.match(/\*\*Legacy row:\*\* (\d+)/)?.[1])
      .filter((v): v is string => Boolean(v)),
  );

  let created = 0;
  let skipped = 0;
  for (const row of rows) {
    if (alreadyImported.has(String(row.excelRow))) {
      skipped++;
      continue;
    }
    const sites = siteCodes(row.customerRaw);
    const status = mapStatus(row.statusRaw);
    const createdAt = parseLegacyDate(row.dateValue);
    const title = buildTitle(sites, row.issueText, row.slNo);
    const description = buildDescription(row, sites);

    if (!createdAt) console.warn(`  ! row ${row.excelRow}: no parseable date in "${row.dateRaw}" -> createdAt left to default`);

    console.log(`\nRow ${row.excelRow} (Sl no ${row.slNo || "?"})`);
    console.log(`  title:     ${title}`);
    console.log(`  status:    ${status}`);
    console.log(`  createdAt: ${createdAt ? createdAt.toISOString() : "(default: now)"}`);

    if (dryRun) {
      created++;
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const updatedCompany = await tx.company.update({
        where: { id: company.id },
        data: { nextIssueNumber: { increment: 1 } },
        select: { nextIssueNumber: true },
      });
      const number = updatedCompany.nextIssueNumber - 1;
      await tx.issue.create({
        data: {
          companyId: company.id,
          number,
          title,
          description,
          status,
          priority: "P3",
          reporterId: null,
          reporterName: REPORTER_NAME,
          // The sheet date is when the customer reported it; createdAt stays the import time.
          reportedAt: createdAt ?? undefined,
          closedAt: status === "CLOSED" ? new Date() : null,
        },
      });
    });
    created++;
  }

  if (!dryRun && hasCompanyAccess) {
    const staff = await prisma.user.findMany({ where: { active: true, role: { in: ["HANDLER", "VIEWER"] } }, select: { id: true } });
    const granted = await prisma.companyAccess.createMany({
      data: staff.map((u) => ({ userId: u.id, companyId: company.id })),
      skipDuplicates: true,
    });
    console.log(`Granted Kaynes access to ${granted.count} handler/viewer account(s).`);
  }

  console.log(`\n${dryRun ? "[dry-run] would create" : "Created"} ${created} issue(s), skipped ${skipped} already-imported row(s).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
