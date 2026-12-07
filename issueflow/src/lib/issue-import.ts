import ExcelJS from "exceljs";
import type { IssueStatus, Priority } from "@/lib/constants";
import { AppError } from "@/lib/errors";
import { zonedTime } from "@/lib/timezone";

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export type ImportDraft = {
  row: number;
  title: string;
  /** Customer-visible: the issue text and details only. */
  description: string;
  /** Staff-only: contact, solution, comments and the original cell text, saved as one internal comment. */
  note: string;
  status: IssueStatus;
  priority: Priority;
  /** When the customer reported it (organisation timezone). null = use the import time. */
  reportedAt: Date | null;
  /** Branch code or name as written, matched against the company's branches on import. */
  branch: string;
  warnings: string[];
};

type Field = "title" | "description" | "status" | "priority" | "customer" | "branch" | "contact" | "date" | "solution" | "comments" | "frequency" | "slNo";

// Header text is compared lowercase with everything but letters/digits removed.
const HEADER_ALIASES: Record<Field, string[]> = {
  title: ["issue", "title", "summary", "issuetitle"],
  description: ["description", "details"],
  status: ["status"],
  priority: ["priority"],
  customer: ["customer"],
  branch: ["branch", "branchcode", "site", "sitecode", "plant"],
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

// Real Excel dates arrive as Date objects whose UTC fields hold the wall time typed
// in the sheet. Text dates are dd/mm/yyyy, possibly with trailing notes, an optional
// "(1:06pm)" time, or a doubled slash. Both are read as wall time in the organisation's timezone.
export function parseDate(value: unknown, timeZone = "UTC"): { date: Date | null; warning?: string } {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { date: null };
    return { date: zonedTime(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate(), value.getUTCHours(), value.getUTCMinutes(), timeZone) };
  }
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
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return { date: null, warning: `Invalid date "${text}", using the import time` };
  }
  return { date: zonedTime(year, month, day, hour, minute, timeZone) };
}

// Site codes in brackets that contain a digit, e.g. "Kaynes(K-01)" -> ["K-01"].
// Used as the branch when the sheet has no Branch column.
export function siteTags(customer: string) {
  return [...new Set([...customer.matchAll(/\(([^()]*\d[^()]*)\)/g)].map((match) => match[1].trim().toUpperCase()))];
}

// What the customer may read through a share link. Everything else goes into buildNote.
function buildDescription(fields: Record<Field, string>, fullTitle: string | null) {
  const parts: string[] = [];
  if (fullTitle) parts.push(`### Issue (full text, the title was shortened)\n${fullTitle}`);
  if (fields.description) parts.push(`### Details\n${fields.description}`);
  return parts.join("\n\n");
}

export const NOTE_MARKER = "**Imported from Excel row:**";

// Staff-only internal comment: contact person, solution, comments and where the row came from.
function buildNote(fields: Record<Field, string>, row: number) {
  const lines: string[] = [];
  if (fields.customer) lines.push(`**Customer (as written):** ${fields.customer}`);
  if (fields.contact) lines.push(`**Contact person:** ${fields.contact}`);
  if (fields.date) lines.push(`**Reported (as written):** ${fields.date}`);
  lines.push(`${NOTE_MARKER} ${row}${fields.slNo ? ` (Sl no ${fields.slNo.replace(/\.0$/, "")})` : ""}`);
  const sections: [string, string][] = [
    ["Solution", fields.solution],
    ["Comments", fields.comments],
    ["Frequency", fields.frequency],
  ];
  for (const [heading, body] of sections) if (body) lines.push("", `### ${heading}`, body);
  return lines.join("\n");
}

export async function parseIssueWorkbook(bytes: Buffer, timeZone = "UTC"): Promise<ImportDraft[]> {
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
      const date = parseDate(raw.date, timeZone);
      for (const warning of [status.warning, priority.warning, date.warning]) if (warning) warnings.push(warning);
      let title = fields.title;
      if (!title) {
        title = `Imported issue (row ${rowNumber})`;
        warnings.push("No issue text in this row, used a placeholder title");
      }
      let branch = fields.branch;
      if (!branch) {
        const tags = siteTags(fields.customer);
        if (tags.length === 1) branch = tags[0];
        else if (tags.length > 1) warnings.push(`Customer "${fields.customer}" names several sites (${tags.join(", ")}); no branch set`);
      }
      drafts.push({
        row: rowNumber,
        title: title.slice(0, 200),
        description: buildDescription(fields, title.length > 200 ? title : null),
        note: buildNote(fields, rowNumber),
        status: status.status,
        priority: priority.priority,
        reportedAt: date.date,
        branch,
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

export const TEMPLATE_HEADERS = ["Sl no", "Date and Time", "Customer", "Branch", "Person contacted", "Issue", "Status", "Solution", "Comments", "frequency", "Priority"];

export async function buildImportTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Issues");
  sheet.addRow(TEMPLATE_HEADERS).font = { bold: true };
  sheet.columns = TEMPLATE_HEADERS.map((header) => ({ width: header === "Issue" || header === "Solution" ? 48 : 20 }));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const statusColumn = TEMPLATE_HEADERS.indexOf("Status") + 1;
  const priorityColumn = TEMPLATE_HEADERS.indexOf("Priority") + 1;
  for (let row = 2; row <= MAX_IMPORT_ROWS + 1; row += 1) {
    sheet.getCell(row, statusColumn).dataValidation = { type: "list", allowBlank: true, formulae: ['"Open,Pending,In progress,Closed"'] };
    sheet.getCell(row, priorityColumn).dataValidation = { type: "list", allowBlank: true, formulae: ['"P1,P2,P3,P4"'] };
  }
  const help = workbook.addWorksheet("Instructions");
  help.columns = [{ width: 22 }, { width: 90 }];
  help.addRow(["Column", "What to enter"]).font = { bold: true };
  help.addRows([
    ["Issue (required)", "One line describing the problem. Becomes the issue title (max 200 characters)."],
    ["Status", "Open, Pending, In progress or Closed. Blank means Open. Completed/Done also count as Closed."],
    ["Priority", "P1 (highest) to P4. Blank means P3."],
    ["Date and Time", "When the customer reported it, as an Excel date or dd/mm/yyyy (organisation timezone). Blank uses the import time."],
    ["Branch", "Branch code or name of the chosen company, for example K-01. Unknown branches are listed as warnings."],
    ["Customer", "As written. If Branch is blank, a site code in brackets, for example Kaynes(K-01), is used as the branch."],
    ["Person contacted", "Customer contact. Saved in a staff-only comment."],
    ["Solution / Comments / frequency", "Saved in a staff-only comment, never shown to the customer."],
    ["Sl no", "Optional reference number. Saved in the staff-only comment."],
    ["", "Fill the Issues sheet from row 2 (up to 1000 rows), save as .xlsx, then upload it under Issues > Import issues from Excel."],
  ]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
