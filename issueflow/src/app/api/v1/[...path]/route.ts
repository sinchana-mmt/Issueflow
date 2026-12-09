import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";
import { AppError } from "@/lib/errors";
import { api, queryRecord, readJson } from "@/server/http";
import { deleteAttachment, readAttachmentForActor, saveAttachment } from "@/server/attachments";
import { assignIssue, escalateIssue } from "@/server/assignments";
import { createBranch, listBranches, updateBranch } from "@/server/branches";
import { addComment, deleteComment } from "@/server/comments";
import { createCompany, deleteCompany, getCompany, listCompanies, updateCompany } from "@/server/companies";
import { getDashboard } from "@/server/dashboard";
import { importIssues } from "@/server/import";
import { buildImportTemplate } from "@/lib/issue-import";
import { createIssue, deleteIssue, getIssue, issuesFromRequest, updateIssue } from "@/server/issues";
import { listNotifications, markRead } from "@/server/reminders";
import { buildWorkbook, exportIssues } from "@/server/reports";
import { settingsView, updateSettings } from "@/server/settings";
import { storageStatus } from "@/server/storage";
import { addShareRecipient, createShareLink, removeShareRecipient, revokeShareLink } from "@/server/share";
import { grantCompanyAccess, listCompanyAccess, revokeCompanyAccess } from "@/server/company-access";
import { changeOwnPassword, createUser, deleteUser, getEmployee, listPeople, listUsers, updateUser } from "@/server/users";
import { prisma } from "@/lib/prisma";
import { assertCan } from "@/server/access";
import type { Actor } from "@/lib/permissions";

type Route = {
  method: string;
  pattern: string;
  handle: (actor: Actor, request: Request, params: Record<string, string>) => Promise<unknown>;
};

const routes: Route[] = [
  { method: "GET", pattern: "dashboard", handle: (actor, request) => getDashboard(actor, companyParam(request), branchParam(request)) },
  { method: "GET", pattern: "users", handle: (actor) => { assertCan(actor, "user.manage"); return listUsers(); } },
  { method: "GET", pattern: "people", handle: () => listPeople() },
  { method: "GET", pattern: "users/:id", handle: (actor, _request, params) => { assertCan(actor, "user.manage"); return getEmployee(actor, params.id); } },
  { method: "POST", pattern: "users", handle: (actor, request) => readJson(request).then((body) => createUser(actor, body)) },
  { method: "PATCH", pattern: "users/:id", handle: (actor, request, params) => readJson(request).then((body) => updateUser(actor, params.id, body)) },
  { method: "DELETE", pattern: "users/:id", handle: (actor, _request, params) => deleteUser(actor, params.id) },
  { method: "POST", pattern: "users/me/password", handle: (actor, request) => readJson(request).then((body) => changeOwnPassword(actor, body)) },
  { method: "GET", pattern: "companies", handle: (actor, request) => listCompanies(new URL(request.url).searchParams.get("q") || "", actor) },
  { method: "POST", pattern: "companies", handle: (actor, request) => readJson(request).then((body) => createCompany(actor, body)) },
  { method: "GET", pattern: "companies/:id", handle: (actor, _request, params) => { assertCan(actor, "company.manage"); return getCompany(params.id, actor); } },
  { method: "PATCH", pattern: "companies/:id", handle: (actor, request, params) => readJson(request).then((body) => updateCompany(actor, params.id, body)) },
  { method: "DELETE", pattern: "companies/:id", handle: (actor, _request, params) => deleteCompany(actor, params.id) },
  { method: "POST", pattern: "companies/:id/share-links", handle: (actor, request, params) => readJson(request).then((body) => createShareLink(actor, params.id, body)) },
  { method: "POST", pattern: "share-links/:id/revoke", handle: (actor, _request, params) => revokeShareLink(actor, params.id) },
  { method: "GET", pattern: "companies/:id/branches", handle: (actor, _request, params) => listBranches(actor, params.id) },
  { method: "POST", pattern: "companies/:id/branches", handle: (actor, request, params) => readJson(request).then((body) => createBranch(actor, params.id, body)) },
  { method: "PATCH", pattern: "branches/:id", handle: (actor, request, params) => readJson(request).then((body) => updateBranch(actor, params.id, body)) },
  { method: "GET", pattern: "companies/:id/access", handle: (actor, _request, params) => listCompanyAccess(actor, params.id) },
  { method: "POST", pattern: "companies/:id/access", handle: (actor, request, params) => readJson(request).then((body) => grantCompanyAccess(actor, params.id, (body as { userId: string }).userId)) },
  { method: "DELETE", pattern: "companies/:id/access/:userId", handle: (actor, _request, params) => revokeCompanyAccess(actor, params.id, params.userId) },
  { method: "POST", pattern: "share-links/:id/recipients", handle: (actor, request, params) => readJson(request).then((body) => addShareRecipient(actor, params.id, (body as { email: string }).email)) },
  { method: "DELETE", pattern: "share-links/:id/recipients/:recipientId", handle: (actor, _request, params) => removeShareRecipient(actor, params.id, params.recipientId) },
  { method: "GET", pattern: "issues", handle: (actor, request) => issuesFromRequest(actor, queryRecord(request)) },
  { method: "POST", pattern: "issues", handle: (actor, request) => readJson(request).then((body) => createIssue(actor, body)) },
  { method: "POST", pattern: "issues/import", handle: async (actor, request) => {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError(400, "VALIDATION_ERROR", "Choose an Excel file to import");
    return importIssues(actor, String(form.get("companyId") || form.get("compId") || ""), file, {
      dryRun: form.get("dryRun") === "true",
      createMissingBranches: form.get("createMissingBranches") === "true",
    });
  } },
  { method: "GET", pattern: "issues/import-template.xlsx", handle: async (actor) => {
    assertCan(actor, "issue.import");
    return new Response(await buildImportTemplate(), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": "attachment; filename=\"issue-import-template.xlsx\"",
      },
    });
  } },
  { method: "GET", pattern: "issues/:id", handle: (actor, _request, params) => getIssue(params.id, actor) },
  { method: "PATCH", pattern: "issues/:id", handle: (actor, request, params) => readJson(request).then((body) => updateIssue(actor, params.id, body)) },
  { method: "DELETE", pattern: "issues/:id", handle: (actor, _request, params) => deleteIssue(actor, params.id) },
  { method: "POST", pattern: "issues/:id/assign", handle: (actor, request, params) => readJson(request).then((body) => assignIssue(actor, params.id, body)) },
  { method: "POST", pattern: "issues/:id/escalate", handle: (actor, request, params) => readJson(request).then((body) => escalateIssue(actor, params.id, body)) },
  { method: "POST", pattern: "issues/:id/comments", handle: (actor, request, params) => readJson(request).then((body) => addComment(actor, params.id, body)) },
  { method: "DELETE", pattern: "comments/:id", handle: (actor, _request, params) => deleteComment(actor, params.id) },
  { method: "POST", pattern: "issues/:id/attachments", handle: async (actor, request, params) => {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError(400, "VALIDATION_ERROR", "Choose a file to upload");
    return saveAttachment(actor, params.id, file, form.get("shareable") === "true");
  } },
  { method: "GET", pattern: "attachments/:id", handle: async (actor, _request, params) => {
    const { file, bytes } = await readAttachmentForActor(actor, params.id);
    return fileResponse(file.fileName, file.mimeType, bytes);
  } },
  { method: "DELETE", pattern: "attachments/:id", handle: (actor, _request, params) => deleteAttachment(actor, params.id) },
  { method: "GET", pattern: "issues/:id/activity", handle: (actor, _request, params) => getIssue(params.id, actor).then((issue) => issue.activity) },
  { method: "GET", pattern: "notifications", handle: (actor) => listNotifications(actor) },
  { method: "POST", pattern: "notifications/read", handle: (actor, request) => readJson(request).then((body) => markRead(actor, body as { id?: string; all?: boolean })) },
  { method: "GET", pattern: "settings", handle: (actor) => settingsView(actor) },
  { method: "GET", pattern: "system/storage", handle: (actor) => storageStatus(actor) },
  { method: "PATCH", pattern: "settings", handle: (actor, request) => readJson(request).then((body) => updateSettings(actor, body)) },
  { method: "GET", pattern: "reports", handle: async (actor, request) => {
    assertCan(actor, "report.read");
    const { reportSummary } = await import("@/server/reports");
    return reportSummary(actor, companyParam(request), branchParam(request));
  } },
  { method: "GET", pattern: "audit", handle: async (actor) => {
    assertCan(actor, "audit.read");
    const rows = await prisma.adminAudit.findMany({
      include: { actor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: row.metadata,
      createdAt: row.createdAt.toISOString(),
      actor: row.actorName || row.actor?.name || "Removed",
    }));
  } },
  { method: "GET", pattern: "exports/issues.csv", handle: async (actor, request) => csvResponse(await exportIssues(actor, queryRecord(request))) },
  { method: "GET", pattern: "exports/issues.json", handle: async (actor, request) => {
    const issues = await exportIssues(actor, queryRecord(request));
    return new Response(JSON.stringify({ issues }, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": "attachment; filename=\"issues.json\"",
      },
    });
  } },
  { method: "GET", pattern: "exports/issues.xlsx", handle: async (actor, request) => {
    const issues = await exportIssues(actor, queryRecord(request));
    const bytes = await buildWorkbook(issues);
    return new Response(bytes, {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": "attachment; filename=\"issues.xlsx\"",
      },
    });
  } },
];

function companyParam(request: Request) {
  const value = new URL(request.url).searchParams.get("companyId");
  return value && value !== "all" ? value : undefined;
}

function branchParam(request: Request) {
  return new URL(request.url).searchParams.get("branchId") || undefined;
}

function fileResponse(fileName: string, mimeType: string, bytes: Buffer) {
  const inline = mimeType.startsWith("image/") || mimeType === "application/pdf";
  const filename = fileName.replace(/["\r\n]/g, "");
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": mimeType,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}

function csvResponse(issues: Awaited<ReturnType<typeof exportIssues>>) {
  const header = ["Key", "Title", "Company", "Company code", "Comp ID", "Branch code", "Branch", "Status", "Priority", "Assignee", "Reporter", "Escalated to", "Due", "Reported", "Closed", "Created", "Updated"];
  const lines = issues.map((issue) => [issue.key, issue.title, issue.company.name, issue.company.key, issue.company.compId, issue.branch?.code || "", issue.branch?.name || "", issue.status, issue.priority, issue.assignee?.name || "", issue.reporter.name, issue.escalatedTo?.name || "", issue.dueDate || "", issue.reportedAt, issue.closedAt || "", issue.createdAt, issue.updatedAt]);
  return new NextResponse(toCsv([header, ...lines]), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=\"issues.csv\"",
    },
  });
}

function match(method: string, parts: string[]) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const segments = route.pattern.split("/");
    if (segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      if (segment.startsWith(":")) params[segment.slice(1)] = decodeURIComponent(parts[index]);
      else if (segment !== parts[index]) matched = false;
    }
    if (matched) return { route, params };
  }
  return null;
}

function handler(method: string) {
  return api(async (actor, request, params) => {
    const parts = (params.path || "").split("/").filter(Boolean);
    const found = match(method, parts);
    if (!found) throw new AppError(404, "NOT_FOUND", "Unknown endpoint");
    return found.route.handle(actor, request, found.params);
  });
}

export const GET = handler("GET");
export const POST = handler("POST");
export const PATCH = handler("PATCH");
export const DELETE = handler("DELETE");
