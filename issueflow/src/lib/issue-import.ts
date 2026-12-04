import ExcelJS from "exceljs";
import type { IssueStatus, Priority } from "@/lib/constants";
import { AppError } from "@/lib/errors";

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export type ImportDraft = {
  row: number;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  createdAt: Date | null;
  warnings: string[];
};

type Field = "title" | "description" | "status" | "priority" | "customer" | "contact" | "date" | "solution" | "comments" | "frequency" | "slNo";

// Header text is compared lowercase with everything but letters/digits removed.
const HEADER_ALIASES: Record<Field, string[]> = {
  title: ["issue", "title", "summary", "issuetitle"],
  description: ["description", "details"],
  status: ["status"],
  priority: ["priority"],
  customer: ["customer", "site", "sitecode"],
  contact: ["personcontacted", "contact", "contactperson", "reportedby"],
  date: ["dateandtime", "date", "reported", "reportedon", "created"],
  solution: ["solution", "resolution"],
  comments: ["comments", "comment", "notes", "remarks"],
  frequency: ["frequency"],
  slNo: ["slno", "sno", "serialno", "sl"],
};

const normalizeHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const cell = value as { richText?: { text: string }[]; text?: unknown; result?: unknown };
    if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text).join("").trim();
    if (cell.text !== undefined) return cellText(cell.text);
    if (cell.result !== undefined) return cellText(cell.result);
    return "";
  }
  return String(value).trim();
}

export function mapStatus(raw: string): { status: IssueStatus; warning?: string } {
  const text = normalizeHeader(raw);
  if (!text || text === "open" || text === "new") return { status: "OPEN" };
  if (text === "pending" || text === "onhold") return { status: "PENDING" };
  if (text.includes("progress") || text === "wip") return { status: "IN_PROGRESS" };
  if (/^(closed|complet|compete|done|resolved|fixed)/.test(text)) return { status: "CLOSED" };
  return { status: "OPEN", warning: `Unrecognised status "${raw}", imported as Open` };
}

export function mapPriority(raw: string): { priority: Priority; warning?: string } {
  const text = normalizeHeader(raw);
  if (!text) return { priority: "P3" };
  const numbered = text.match(/^p?([1-4])$/);
  if (numbered) return { priority: `P${numbered[1]}` as Priority };
  const words: Record<string, Priority> = { critical: "P1", urgent: "P1", high: "P2", medium: "P3", normal: "P3", low: "P4" };
  if (words[text]) return { priority: words[text] };
  return { priority: "P3", warning: `Unrecognised priority "${raw}", imported as P3` };
}

// Real Excel dates arrive as Date objects. Text dates are dd/mm/yyyy, possibly
// with trailing notes, an optional "(1:06pm)" time, or a doubled slash.
export function parseDate(value: unknown): { date: Date | null; warning?: string } {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? { date: null } : { date: value };
  const text = cellText(value);
  if (!text) return { date: null };
  const match = text.match(/(\d{1,2})\/+(\d{1,2})\/+(\d{4})/);
  if (!match) return { date: null, warning: `Could not read date "${text}", using the import time` };
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  let hour = 12;
  let minute = 0;
  const time = text.match(/(\d{1,2}):(\d{2})\s*([ap]m)/i);
  if (time) {
    hour = Number(time[1]) % 12 + (time[3].toLowerCase() === "pm" ? 12 : 0);
    minute = Number(time[2]);
  }
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) {
    return { date: null, warning: `Invalid date "${text}", using the import time` };
  }
  return { date };
}

// Brackets that contain a digit, e.g. "Kaynes(K-01)" -> "K-01".
function siteTag(customer: string) {
  const tags = [...customer.matchAll(/\(([^()]*\d[^()]*)\)/g)].map((match) => match[1].trim().toUpperCase());
  return [...new Set(tags)].join("/");
}

function buildDescription(fields: Record<Field, string>, row: number, fullTitle: string | null) {
  const lines: string[] = [];
  if (fields.customer) lines.push(`**Customer (as written):** ${fields.customer}`);
  if (fields.contact) lines.push(`**Contact person:** ${fields.contact}`);
  if (fields.date) lines.push(`**Reported (as written):** ${fields.date}`);
  lines.push(`**Imported from Excel row:** ${row}${fields.slNo ? ` (Sl no ${fields.slNo.replace(/\.0$/, "")})` : ""}`);
  const sections: [string, string][] = [
    ["Issue (full text, the title was shortened)", fullTitle ?? ""],
    ["Details", fields.description],
    ["Solution", fields.solution],
    ["Comments", fields.comments],
    ["Frequency", fields.frequency],
  ];
  for (const [heading, body] of sections) if (body) lines.push("", `### ${heading}`, body);
  return lines.join("\n");
}

export async function parseIssueWorkbook(bytes: Buffer): Promise<ImportDraft[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "That file is not a valid .xlsx workbook");
  }

  for (const sheet of workbook.worksheets) {
    const columns = findHeader(sheet);
    if (!columns) continue;
    const drafts: ImportDraft[] = [];
    for (let rowNumber = columns.headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const raw = {} as Record<Field, unknown>;
      const fields = {} as Record<Field, string>;
      for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
        const column = columns.byField[field];
        raw[field] = column ? row.getCell(column).value : null;
        fields[field] = cellText(raw[field]);
      }
      if (Object.values(fields).every((value) => value === "")) continue;
      if (drafts.length >= MAX_IMPORT_ROWS) {
        throw new AppError(400, "VALIDATION_ERROR", `A single import is limited to ${MAX_IMPORT_ROWS} rows. Split the file and import it in parts.`);
      }
      const warnings: string[] = [];
      const status = mapStatus(fields.status);
      const priority = mapPriority(fields.priority);
      const date = parseDate(raw.date);
      for (const warning of [status.warning, priority.warning, date.warning]) if (warning) warnings.push(warning);
      let title = fields.title;
      if (!title) {
        title = `Imported issue (row ${rowNumber})`;
        warnings.push("No issue text in this row, used a placeholder title");
      }
      const tag = siteTag(fields.customer);
      const fullTitle = tag ? `[${tag}] ${title}` : title;
      drafts.push({
        row: rowNumber,
        title: fullTitle.slice(0, 200),
        description: buildDescription(fields, rowNumber, fullTitle.length > 200 ? title : null),
        status: status.status,
        priority: priority.priority,
        createdAt: date.date,
        warnings,
      });
    }
    if (drafts.length > 0) return drafts;
  }
  throw new AppError(400, "VALIDATION_ERROR", "No issue rows found. The first row needs headers such as Issue (or Title), Status, Solution.");
}

function findHeader(sheet: ExcelJS.Worksheet) {
  const lastRow = Math.min(sheet.rowCount, 10);
  for (let headerRow = 1; headerRow <= lastRow; headerRow += 1) {
    const byField: Partial<Record<Field, number>> = {};
    sheet.getRow(headerRow).eachCell((cell, column) => {
      const header = normalizeHeader(cellText(cell.value));
      for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
        if (byField[field] === undefined && HEADER_ALIASES[field].includes(header)) byField[field] = column;
      }
    });
    if (byField.title !== undefined) return { headerRow, byField };
  }
  return null;
}

export const TEMPLATE_HEADERS = ["Sl no", "Date and Time", "Customer", "Person contacted", "Issue", "Status", "Solution", "Comments", "frequency", "Priority"];

export async function buildImportTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Issues");
  sheet.addRow(TEMPLATE_HEADERS).font = { bold: true };
  sheet.columns = TEMPLATE_HEADERS.map((header) => ({ width: header === "Issue" || header === "Solution" ? 48 : 20 }));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  for (let row = 2; row <= MAX_IMPORT_ROWS + 1; row += 1) {
    sheet.getCell(row, 6).dataValidation = { type: "list", allowBlank: true, formulae: ['"Open,Pending,In progress,Closed"'] };
    sheet.getCell(row, 10).dataValidation = { type: "list", allowBlank: true, formulae: ['"P1,P2,P3,P4"'] };
  }
  const help = workbook.addWorksheet("Instructions");
  help.columns = [{ width: 22 }, { width: 90 }];
  help.addRow(["Column", "What to enter"]).font = { bold: true };
  help.addRows([
    ["Issue (required)", "One line describing the problem. Becomes the issue title (max 200 characters)."],
    ["Status", "Open, Pending, In progress or Closed. Blank means Open. Completed/Done also count as Closed."],
    ["Priority", "P1 (highest) to P4. Blank means P3."],
    ["Date and Time", "When it was reported, as an Excel date or dd/mm/yyyy. Blank uses the import time."],
    ["Customer", "Site code in brackets, for example Kaynes(K-01), is added to the title as [K-01]."],
    ["Person contacted", "Customer contact. Saved in the description."],
    ["Solution / Comments / frequency", "Saved in the description."],
    ["Sl no", "Optional reference number. Saved in the description."],
    ["", "Fill the Issues sheet from row 2 (up to 1000 rows), save as .xlsx, then upload it under Issues > Import issues from Excel."],
  ]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
