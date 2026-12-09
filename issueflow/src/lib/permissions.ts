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

// VIEWER: reads issues and the dashboard only (reading needs no action).
const viewer = new Set<Action>([]);

// HANDLER: read/write on issues, including assigning them. Nothing else.
const handler = new Set<Action>([
  ...viewer,
  "issue.create",
  "issue.update",
  "issue.assign",
  "issue.escalate",
  "issue.status",
  "comment.create",
  "attachment.upload",
]);

const admin = new Set<Action>([
  ...handler,
  "company.manage",
  "user.manage",
  "report.read",
  "issue.import",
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

// Handlers have read/write on every issue, not only their own.
export function canEditIssue(actor: Actor) {
  return can(actor, "issue.update");
}

export function canChangeStatus(actor: Actor) {
  return can(actor, "issue.status");
}

/**
 * Every active employee sees every company and its issues, so the dashboard
 * and issue lists are the same for everyone. (Per-company grants are no longer
 * used to restrict anyone.)
 */
export function hasFullCompanyAccess(actor: Actor) {
  return actor.active;
}

export function isAdmin(actor: Actor) {
  return actor.active && (actor.role === "SUPERADMIN" || actor.role === "ADMIN");
}
