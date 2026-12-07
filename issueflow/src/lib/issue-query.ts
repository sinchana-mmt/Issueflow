import type { Prisma } from "@prisma/client";
import { ISSUE_STATUSES, PRIORITIES } from "@/lib/constants";
import { parseIssueKey } from "@/lib/keys";
import { dayEndInZone, dayStartInZone } from "@/lib/timezone";

export type IssueListQuery = {
  q?: string;
  companyId?: string;
  branchId?: string;
  status: string[];
  priority: string[];
  assigneeId?: string;
  reporterId?: string;
  escalatedToId?: string;
  /** Reported-on range (YYYY-MM-DD, organisation timezone). The parameter names predate reportedAt. */
  createdFrom?: string;
  createdTo?: string;
  closedFrom?: string;
  closedTo?: string;
  unassigned: boolean;
  sort: "reportedAt" | "updatedAt" | "priority" | "dueDate" | "number";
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
  // "createdAt" is the old name of the reported-date sort; keep old links working.
  const sortValue = one(input.sort) === "createdAt" ? "reportedAt" : one(input.sort);
  const sort = sortValue === "reportedAt" || sortValue === "updatedAt" || sortValue === "priority" || sortValue === "dueDate" || sortValue === "number"
    ? sortValue
    : defaults.sort || "updatedAt";
  const dirValue = one(input.dir);
  const dir = dirValue === "asc" || dirValue === "desc" ? dirValue : defaults.dir || "desc";
  const archivedValue = one(input.archived);
  const archived = archivedValue === "archived" || archivedValue === "all" ? archivedValue : "active";
  return {
    q: one(input.q) || undefined,
    companyId: one(input.companyId) === "all" ? undefined : one(input.companyId) || defaults.companyId,
    branchId: one(input.branchId) || undefined,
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

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Day filters cover whole calendar days in the organisation's timezone: "from 5 Dec"
 * in Asia/Kolkata starts at 4 Dec 18:30 UTC. Malformed dates are ignored.
 */
function dayRange(from: string | undefined, to: string | undefined, timeZone: string) {
  const start = from && DAY.test(from) ? dayStartInZone(from, timeZone) : undefined;
  const end = to && DAY.test(to) ? dayEndInZone(to, timeZone) : undefined;
  if (!start && !end) return undefined;
  return { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) };
}

export function issueWhere(query: IssueListQuery, actorId?: string, timeZone = "UTC"): Prisma.IssueWhereInput {
  const where: Prisma.IssueWhereInput = {};
  if (query.ids.length) where.id = { in: query.ids };
  if (query.companyId) where.companyId = query.companyId;
  if (query.branchId === "none") where.branchId = null;
  else if (query.branchId) where.branchId = query.branchId;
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
  const reported = dayRange(query.createdFrom, query.createdTo, timeZone);
  if (reported) where.reportedAt = reported;
  const closed = dayRange(query.closedFrom, query.closedTo, timeZone);
  if (closed) where.closedAt = closed;
  if (query.q) {
    const key = parseIssueKey(query.q);
    const text = { contains: query.q, mode: "insensitive" as const };
    where.OR = [
      { title: text },
      { description: text },
      { company: { name: text } },
      { company: { key: text } },
      { company: { compId: text } },
      { branch: { name: text } },
      { branch: { code: text } },
      { reporter: { name: text } },
      { assignee: { name: text } },
      ...(key ? [{ company: { key: key.companyKey }, number: key.number }] : []),
    ];
  }
  return where;
}

/** Sort order with the id as a tiebreaker, so pages never repeat or skip rows that share a sort value. */
export function issueOrder(query: IssueListQuery): Prisma.IssueOrderByWithRelationInput[] {
  const primary: Prisma.IssueOrderByWithRelationInput = query.sort === "dueDate"
    ? { dueDate: { sort: query.dir, nulls: "last" } }
    : { [query.sort]: query.dir };
  return [primary, { id: "asc" }];
}
