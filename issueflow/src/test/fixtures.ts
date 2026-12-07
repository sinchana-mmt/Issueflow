import type { Actor } from "@/lib/permissions";

export function actor(role: Actor["role"], id = role.toLowerCase()): Actor {
  return { id, name: `${role} user`, email: `${id}@example.com`, role, active: true };
}

/** An Issue row with every relation getIssue/serializeCard read, overridable per test. */
export function issueRow(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-12-05T06:00:00.000Z");
  return {
    id: "issue1",
    companyId: "c1",
    branchId: null,
    number: 1,
    title: "Printer down",
    description: null,
    status: "OPEN",
    priority: "P3",
    assigneeId: null,
    reporterId: "handler",
    reporterName: "HANDLER user",
    escalatedToId: null,
    dueDate: null,
    closedAt: null,
    archivedAt: null,
    reportedAt: now,
    createdAt: now,
    updatedAt: now,
    company: { id: "c1", key: "ACME", name: "Acme", compId: "ACME-CORP", archivedAt: null },
    branch: null,
    assignee: null,
    reporter: { id: "handler", name: "HANDLER user" },
    escalatedTo: null,
    comments: [],
    attachments: [],
    activities: [],
    assignments: [],
    escalations: [],
    ...overrides,
  };
}

export const company = { id: "c1", compId: "ACME-CORP", key: "ACME", name: "Acme", nextIssueNumber: 1, archivedAt: null };
