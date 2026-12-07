import type { Workbook } from "exceljs";
import type { Prisma } from "@prisma/client";
import { MAX_EXPORT_ROWS } from "@/lib/constants";
import { AppError } from "@/lib/errors";
import { formatIssueKey } from "@/lib/keys";
import { issueOrder, issueWhere, parseIssueQuery } from "@/lib/issue-query";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { localMonth } from "@/lib/timezone";
import { assertCan, audit, issueCompanyScopeWhere } from "@/server/access";
import { getDashboard } from "@/server/dashboard";
import { orgTimeZone } from "@/server/settings";

const include = {
  company: { select: { id: true, key: true, name: true, compId: true } },
  branch: { select: { id: true, code: true, name: true } },
  assignee: { select: { id: true, name: true, email: true } },
  reporter: { select: { id: true, name: true, email: true } },
  escalatedTo: { select: { id: true, name: true, email: true } },
  comments: { orderBy: { createdAt: "asc" as const } },
  attachments: { orderBy: { createdAt: "asc" as const } },
  activities: { orderBy: { createdAt: "asc" as const } },
  assignments: { orderBy: { createdAt: "asc" as const }, include: { actor: { select: { name: true } }, fromUser: { select: { name: true } }, toUser: { select: { name: true } } } },
  escalations: { orderBy: { createdAt: "asc" as const }, include: { actor: { select: { name: true } }, fromUser: { select: { name: true } }, toUser: { select: { name: true } } } },
} as const;

/** Dashboard plus opened/closed per month. Months are calendar months in the organisation timezone; "opened" counts by reported date. */
export async function reportSummary(actor: Actor, companyId?: string, branchId?: string) {
  const dashboard = await getDashboard(actor, companyId, branchId);
  const timeZone = await orgTimeZone();
  const where: Prisma.IssueWhereInput = { AND: [{ archivedAt: null, ...(companyId ? { companyId } : {}), ...(branchId ? { branchId } : {}) }, issueCompanyScopeWhere(actor)] };
  const closed = await prisma.issue.findMany({
    where: { AND: [where, { closedAt: { not: null } }] },
    select: { closedAt: true },
  });
  const months = new Map<string, { opened: number; closed: number }>();
  const reported = await prisma.issue.findMany({ where, select: { reportedAt: true } });
  for (const issue of reported) {
    const key = localMonth(issue.reportedAt, timeZone);
    const row = months.get(key) || { opened: 0, closed: 0 };
    row.opened += 1;
    months.set(key, row);
  }
  for (const issue of closed) {
    if (!issue.closedAt) continue;
    const key = localMonth(issue.closedAt, timeZone);
    const row = months.get(key) || { opened: 0, closed: 0 };
    row.closed += 1;
    months.set(key, row);
  }
  const resolution = [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([month, row]) => ({ month, ...row }));
  return { ...dashboard, resolution };
}

export async function exportIssues(actor: Actor, source: Record<string, string | string[] | undefined>) {
  assertCan(actor, "export");
  const query = parseIssueQuery(source, { page: 1, pageSize: MAX_EXPORT_ROWS });
  const where: Prisma.IssueWhereInput = { AND: [issueWhere(query, actor.id, await orgTimeZone()), issueCompanyScopeWhere(actor)] };
  const total = await prisma.issue.count({ where });
  if (total > MAX_EXPORT_ROWS) {
    throw new AppError(400, "VALIDATION_ERROR", `Narrow the export to ${MAX_EXPORT_ROWS} issues or fewer. This selection has ${total}.`);
  }
  const issues = await prisma.issue.findMany({ where, include, orderBy: issueOrder(query) });
  await audit(actor.id, "export", "issue", undefined, `${issues.length} issues`);
  return issues.map(serializeExport);
}

function serializeExport(issue: {
  id: string;
  number: number;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: Date | null;
  closedAt: Date | null;
  archivedAt: Date | null;
  reportedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  company: { id: string; key: string; name: string; compId: string };
  branch: { id: string; code: string; name: string } | null;
  assignee: { id: string; name: string; email: string } | null;
  reporter: { id: string; name: string; email: string } | null;
  reporterName?: string;
  escalatedTo: { id: string; name: string; email: string } | null;
  comments: { id: string; authorName: string; body: string; createdAt: Date }[];
  attachments: { id: string; fileName: string; mimeType: string; sizeBytes: number; uploadedByName: string; createdAt: Date }[];
  activities: { id: string; actorName: string; action: string; field: string | null; oldValue: string | null; newValue: string | null; createdAt: Date }[];
  assignments: { id: string; actorName: string; actor: { name: string } | null; fromUser: { name: string } | null; toUser: { name: string } | null; createdAt: Date }[];
  escalations: { id: string; actorName: string; toName: string; actor: { name: string } | null; fromUser: { name: string } | null; toUser: { name: string } | null; reason: string; createdAt: Date }[];
}) {
  const key = formatIssueKey(issue.company.key, issue.number);
  return {
    id: issue.id,
    key,
    title: issue.title,
    description: issue.description || "",
    status: issue.status,
    priority: issue.priority,
    company: issue.company,
    branch: issue.branch,
    assignee: issue.assignee,
    reporter: issue.reporter ?? { id: "", name: issue.reporterName || "Removed", email: "" },
    escalatedTo: issue.escalatedTo,
    dueDate: issue.dueDate?.toISOString().slice(0, 10) ?? null,
    closedAt: issue.closedAt?.toISOString() ?? null,
    archivedAt: issue.archivedAt?.toISOString() ?? null,
    reportedAt: issue.reportedAt.toISOString(),
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
    comments: issue.comments.map((comment) => ({ ...comment, issueKey: key, createdAt: comment.createdAt.toISOString() })),
    attachments: issue.attachments.map((file) => ({ id: file.id, issueKey: key, fileName: file.fileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, uploadedByName: file.uploadedByName, createdAt: file.createdAt.toISOString() })),
    assignments: issue.assignments.map((row) => ({ id: row.id, issueKey: key, actorName: row.actorName || row.actor?.name || "Removed", fromName: row.fromUser?.name || "Unassigned", toName: row.toUser?.name || "Unassigned", createdAt: row.createdAt.toISOString() })),
    escalations: issue.escalations.map((row) => ({ id: row.id, issueKey: key, actorName: row.actorName || row.actor?.name || "Removed", fromName: row.fromUser?.name || "Nobody", toName: row.toName || row.toUser?.name || "Removed", reason: row.reason, createdAt: row.createdAt.toISOString() })),
    activity: issue.activities.map((row) => ({ id: row.id, issueKey: key, actorName: row.actorName, action: row.action, field: row.field, oldValue: row.oldValue, newValue: row.newValue, createdAt: row.createdAt.toISOString() })),
  };
}

export async function buildWorkbook(issues: Awaited<ReturnType<typeof exportIssues>>) {
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "IssueFlow";
  addSheet(workbook, "Issues", issues.map((issue) => ({
    Key: issue.key,
    Title: issue.title,
    Description: issue.description,
    Company: issue.company.name,
    "Company code": issue.company.key,
    "Comp ID": issue.company.compId,
    "Branch code": issue.branch?.code || "",
    Branch: issue.branch?.name || "",
    Status: issue.status,
    Priority: issue.priority,
    Assignee: issue.assignee?.name || "",
    Reporter: issue.reporter.name,
    "Escalated to": issue.escalatedTo?.name || "",
    Due: issue.dueDate || "",
    Reported: issue.reportedAt,
    Closed: issue.closedAt || "",
    Created: issue.createdAt,
    Updated: issue.updatedAt,
  })));
  addSheet(workbook, "Comments", issues.flatMap((issue) => issue.comments.map((comment) => ({
    Issue: comment.issueKey, Author: comment.authorName, Body: comment.body, Created: comment.createdAt,
  }))));
  addSheet(workbook, "Assignment History", issues.flatMap((issue) => issue.assignments.map((row) => ({
    Issue: row.issueKey, Actor: row.actorName, From: row.fromName, To: row.toName, Created: row.createdAt,
  }))));
  addSheet(workbook, "Escalations", issues.flatMap((issue) => issue.escalations.map((row) => ({
    Issue: row.issueKey, Actor: row.actorName, From: row.fromName, To: row.toName, Reason: row.reason, Created: row.createdAt,
  }))));
  addSheet(workbook, "Activity History", issues.flatMap((issue) => issue.activity.map((row) => ({
    Issue: row.issueKey, Actor: row.actorName, Action: row.action, Field: row.field || "", "Old value": row.oldValue || "", "New value": row.newValue || "", Created: row.createdAt,
  }))));
  addSheet(workbook, "Attachment Metadata", issues.flatMap((issue) => issue.attachments.map((file) => ({
    Issue: file.issueKey, "File name": file.fileName, Type: file.mimeType, Bytes: file.sizeBytes, Uploader: file.uploadedByName, Created: file.createdAt,
  }))));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSheet(workbook: Workbook, name: string, rows: Record<string, unknown>[]) {
  const sheet = workbook.addWorksheet(name);
  const keys = rows[0] ? Object.keys(rows[0]) : ["Note"];
  sheet.columns = keys.map((key) => ({ header: key, key, width: 24 }));
  sheet.addRows(rows.length ? rows : [{ Note: "No rows" }]);
}
