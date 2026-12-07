export const ROLES = ["SUPERADMIN", "ADMIN", "HANDLER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

export const ISSUE_STATUSES = ["OPEN", "PENDING", "IN_PROGRESS", "CLOSED"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const PRIORITIES = ["P1", "P2", "P3", "P4"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const SHARE_PERMISSIONS = ["READ", "COMMENT", "UPLOAD"] as const;
export type SharePermission = (typeof SHARE_PERMISSIONS)[number];

export const STATUS_LABEL: Record<string, string> = {
  OPEN: "Open",
  PENDING: "Pending",
  IN_PROGRESS: "In Progress",
  CLOSED: "Closed",
};

export const PRIORITY_LABEL: Record<string, string> = {
  P1: "P1 — Critical",
  P2: "P2 — High",
  P3: "P3 — Medium",
  P4: "P4 — Low",
};

export const ROLE_LABEL: Record<string, string> = {
  SUPERADMIN: "Super Admin",
  ADMIN: "Internal Admin",
  HANDLER: "Issue Handler",
  VIEWER: "Internal Viewer",
};

export const SHARE_LABEL: Record<string, string> = {
  READ: "Read only",
  COMMENT: "Read and comment",
  UPLOAD: "Read, comment, and upload",
};

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_EXPORT_ROWS = 5000;

export const ACTIVITY_LABEL: Record<string, string> = {
  ISSUE_CREATED: "created the issue",
  TITLE_CHANGED: "changed the title",
  DESCRIPTION_CHANGED: "changed the description",
  STATUS_CHANGED: "changed the status",
  PRIORITY_CHANGED: "changed the priority",
  ASSIGNEE_CHANGED: "changed the assignee",
  ESCALATED: "escalated the issue",
  DUE_DATE_CHANGED: "changed the due date",
  COMMENT_ADDED: "added a comment",
  COMMENT_DELETED: "deleted a comment",
  ATTACHMENT_UPLOADED: "uploaded an attachment",
  ATTACHMENT_DELETED: "deleted an attachment",
  ARCHIVED: "archived the issue",
  RESTORED: "restored the issue",
  BRANCH_CHANGED: "changed the branch",
  REPORTED_AT_CHANGED: "changed the reported date",
  COMPANY_MERGED: "moved the issue to another company",
};
