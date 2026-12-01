import type { Prisma } from "@prisma/client";
import { ISSUE_STATUSES, PRIORITIES } from "@/lib/constants";
import { parseIssueKey } from "@/lib/keys";

export type IssueListQuery = {
  q?: string;
  companyId?: string;
  status: string[];
  priority: string[];
  assigneeId?: string;
  reporterId?: string;
  escalatedToId?: string;
  createdFrom?: string;
  createdTo?: string;
  closedFrom?: string;
  closedTo?: string;
  unassigned: boolean;
  sort: "createdAt" | "updatedAt" | "priority" | "dueDate" | "number";
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
  archived: "active" | "archived" | "all";
  mine: boolean;
  ids: string[];
};

function many(value: string | string[] | undefined) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((item) => item.split(",")).map((item) => item.trim()).filter(Boolean);
}

function one(value: string | string[] | undefined) {
  const [first] = many(value);
  return first;
}

export function parseIssueQuery(
  input: Record<string, string | string[] | undefined>,
  defaults: Partial<IssueListQuery> = {},
): IssueListQuery {
  const page = Math.max(1, Number(one(input.page) || defaults.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(one(input.pageSize) || defaults.pageSize || 25) || 25));
  const sortValue = one(input.sort);
  const sort = sortValue === "createdAt" || sortValue === "updatedAt" || sortValue === "priority" || sortValue === "dueDate" || sortValue === "number"
    ? sortValue
    : defaults.sort || "updatedAt";
  const dirValue = one(input.dir);
  const dir = dirValue === "asc" || dirValue === "desc" ? dirValue : defaults.dir || "desc";
  const archivedValue = one(input.archived);
  const archived = archivedValue === "archived" || archivedValue === "all" ? archivedValue : "active";
  return {
    q: one(input.q) || undefined,
    companyId: one(input.companyId) === "all" ? undefined : one(input.companyId) || defaults.companyId,
    status: many(input.status).filter((status) => (ISSUE_STATUSES as readonly string[]).includes(status)),
    priority: many(input.priority).filter((priority) => (PRIORITIES as readonly string[]).includes(priority)),
    assigneeId: one(input.assigneeId) || defaults.assigneeId,
    reporterId: one(input.reporterId),
    escalatedToId: one(input.escalatedToId),
    createdFrom: one(input.createdFrom),
    createdTo: one(input.createdTo),
    closedFrom: one(input.closedFrom),
    closedTo: one(input.closedTo),
    unassigned: one(input.unassigned) === "1",
    sort,
    dir,
    page,
    pageSize,
    archived,
    mine: one(input.mine) === "1" || defaults.mine === true,
    ids: many(input.ids),
  };
}

function dayStart(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

function dayEnd(value: string) {
  return new Date(`${value}T23:59:59.999Z`);
}

export function issueWhere(query: IssueListQuery, actorId?: string): Prisma.IssueWhereInput {
  const where: Prisma.IssueWhereInput = {};
  if (query.ids.length) where.id = { in: query.ids };
  if (query.companyId) where.companyId = query.companyId;
  if (query.status.length > 0) where.status = { in: query.status as never };
  if (query.priority.length > 0) where.priority = { in: query.priority as never };
  if (query.unassigned) where.assigneeId = null;
  else if (query.mine && actorId) where.assigneeId = actorId;
  else if (query.assigneeId === "unassigned") where.assigneeId = null;
  else if (query.assigneeId) where.assigneeId = query.assigneeId;
  if (query.reporterId) where.reporterId = query.reporterId;
  if (query.escalatedToId) where.escalatedToId = query.escalatedToId;
  if (query.archived === "active") where.archivedAt = null;
  if (query.archived === "archived") where.archivedAt = { not: null };
  if (query.createdFrom || query.createdTo) {
    where.createdAt = {
      ...(query.createdFrom ? { gte: dayStart(query.createdFrom) } : {}),
      ...(query.createdTo ? { lte: dayEnd(query.createdTo) } : {}),
    };
  }
  if (query.closedFrom || query.closedTo) {
    where.closedAt = {
      ...(query.closedFrom ? { gte: dayStart(query.closedFrom) } : {}),
      ...(query.closedTo ? { lte: dayEnd(query.closedTo) } : {}),
    };
  }
  if (query.q) {
    const key = parseIssueKey(query.q);
    const text = { contains: query.q, mode: "insensitive" as const };
    where.OR = [
      { title: text },
      { description: text },
      { company: { name: text } },
      { company: { key: text } },
      { company: { compId: text } },
      { reporter: { name: text } },
      { assignee: { name: text } },
      ...(key ? [{ company: { key: key.companyKey }, number: key.number }] : []),
    ];
  }
  return where;
}

export function issueOrder(query: IssueListQuery): Prisma.IssueOrderByWithRelationInput {
  if (query.sort === "dueDate") return { dueDate: { sort: query.dir, nulls: "last" } };
  return { [query.sort]: query.dir };
}
