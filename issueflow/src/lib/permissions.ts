import type { Role } from "@/lib/constants";

export type Actor = {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
};

export type Action =
  | "company.manage"
  | "company.access.manage"
  | "user.manage"
  | "user.role"
  | "issue.create"
  | "issue.import"
  | "issue.update"
  | "issue.assign"
  | "issue.escalate"
  | "issue.status"
  | "issue.archive"
  | "comment.create"
  | "comment.delete"
  | "attachment.upload"
  | "attachment.delete"
  | "export"
  | "report.read"
  | "share.manage"
  | "settings.update"
  | "audit.read";

const viewer = new Set<Action>(["report.read"]);

const handler = new Set<Action>([
  ...viewer,
  "issue.create",
  "issue.update",
  "issue.escalate",
  "issue.status",
  "comment.create",
  "attachment.upload",
]);

const admin = new Set<Action>([
  ...handler,
  "company.manage",
  "company.access.manage",
  "user.manage",
  "issue.import",
  "issue.assign",
  "issue.archive",
  "comment.delete",
  "attachment.delete",
  "export",
  "share.manage",
]);

export function can(actor: Actor, action: Action) {
  if (!actor.active) return false;
  if (actor.role === "SUPERADMIN") return true;
  if (actor.role === "ADMIN") return admin.has(action);
  if (actor.role === "HANDLER") return handler.has(action);
  return viewer.has(action);
}

export function canEditIssue(actor: Actor, issue: { assigneeId: string | null; reporterId: string | null }) {
  if (!can(actor, "issue.update")) return false;
  if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
  return issue.assigneeId === actor.id || issue.reporterId === actor.id;
}

export function canChangeStatus(actor: Actor, issue: { assigneeId: string | null }) {
  if (!can(actor, "issue.status")) return false;
  if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
  return issue.assigneeId === actor.id;
}

/**
 * Admins manage company access grants, so they always see every company —
 * otherwise an admin could lock themself out of a company they need to
 * administer. Only HANDLER and VIEWER are restricted to granted companies.
 */
export function hasFullCompanyAccess(actor: Actor) {
  return actor.role === "SUPERADMIN" || actor.role === "ADMIN";
}
