import type { Prisma } from "@prisma/client";
import { ISSUE_STATUSES, PRIORITIES } from "@/lib/constants";
import { formatIssueKey } from "@/lib/keys";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { assertCompanyAccess, issueCompanyScopeWhere } from "@/server/access";
import { serializeCard } from "@/server/issues";

const cardInclude = {
  company: { select: { id: true, key: true, name: true, compId: true } },
  branch: { select: { id: true, code: true, name: true } },
  assignee: { select: { id: true, name: true } },
  reporter: { select: { id: true, name: true } },
  escalatedTo: { select: { id: true, name: true } },
} as const;

/**
 * Counts and lists for the dashboard, scoped to what the actor can see
 * (granted companies plus issues they take part in). Optionally narrowed to one
 * company and one of its branches; counts are also grouped by branch.
 */
export async function getDashboard(actor: Actor, companyId?: string, branchId?: string) {
  if (companyId) await assertCompanyAccess(actor, companyId);
  const scope = issueCompanyScopeWhere(actor);
  const narrow: Prisma.IssueWhereInput = { ...(companyId ? { companyId } : {}), ...(branchId ? { branchId: branchId === "none" ? null : branchId } : {}) };
  const where: Prisma.IssueWhereInput = { AND: [{ archivedAt: null, ...narrow }, scope] };
  const openWhere: Prisma.IssueWhereInput = { AND: [{ status: { not: "CLOSED" as const } }, where] };
  const [total, byStatus, byPriority, byCompany, byBranch, recent, activity, workloadRows, unassignedCount, escalatedCount, assigned, unassigned, escalated] = await Promise.all([
    prisma.issue.count({ where }),
    prisma.issue.groupBy({ by: ["status"], where, _count: true }),
    prisma.issue.groupBy({ by: ["priority"], where, _count: true }),
    prisma.issue.groupBy({ by: ["companyId"], where, _count: true }),
    prisma.issue.groupBy({ by: ["branchId"], where: { AND: [where, { branchId: { not: null } }] }, _count: true }),
    prisma.issue.findMany({ where, include: cardInclude, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 8 }),
    prisma.activityLog.findMany({
      where: { issue: { AND: [narrow, scope] } },
      include: { issue: { select: { id: true, number: true, title: true, company: { select: { key: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    prisma.issue.groupBy({ by: ["assigneeId"], where: { AND: [openWhere, { assigneeId: { not: null } }] }, _count: true }),
    prisma.issue.count({ where: { AND: [openWhere, { assigneeId: null }] } }),
    prisma.issue.count({ where: { AND: [openWhere, { escalatedToId: { not: null } }] } }),
    prisma.issue.findMany({ where: { AND: [openWhere, { assigneeId: actor.id }] }, include: cardInclude, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 8 }),
    prisma.issue.findMany({ where: { AND: [openWhere, { assigneeId: null }] }, include: cardInclude, orderBy: [{ reportedAt: "desc" }, { id: "asc" }], take: 8 }),
    prisma.issue.findMany({ where: { AND: [openWhere, { escalatedToId: { not: null } }] }, include: cardInclude, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 8 }),
  ]);
  const statusCounts = Object.fromEntries(ISSUE_STATUSES.map((status) => [status, 0]));
  for (const row of byStatus) statusCounts[row.status] = row._count;
  const priorityCounts = Object.fromEntries(PRIORITIES.map((priority) => [priority, 0]));
  for (const row of byPriority) priorityCounts[row.priority] = row._count;
  // Names for every company that has a counted issue: a participant may see an issue of a company they have no grant for.
  const companies = await prisma.company.findMany({ where: { id: { in: byCompany.map((row) => row.companyId) } }, select: { id: true, name: true, key: true } });
  const companyName = new Map(companies.map((company) => [company.id, company]));
  const branches = await prisma.branch.findMany({
    where: { id: { in: byBranch.map((row) => row.branchId).filter((id): id is string => Boolean(id)) } },
    select: { id: true, code: true, name: true, companyId: true },
  });
  const branchById = new Map(branches.map((branch) => [branch.id, branch]));
  const users = await prisma.user.findMany({ select: { id: true, name: true } });
  const userName = new Map(users.map((user) => [user.id, user.name]));
  return {
    counts: {
      total,
      open: statusCounts.OPEN,
      pending: statusCounts.PENDING,
      inProgress: statusCounts.IN_PROGRESS,
      closed: statusCounts.CLOSED,
    },
    status: ISSUE_STATUSES.map((status) => ({ status, count: statusCounts[status] })),
    priority: PRIORITIES.map((priority) => ({ priority, count: priorityCounts[priority] })),
    companies: byCompany
      .map((row) => ({ id: row.companyId, name: companyName.get(row.companyId)?.name || "Company", key: companyName.get(row.companyId)?.key || "", count: row._count }))
      .sort((a, b) => b.count - a.count),
    recent: recent.map(serializeCard),
    activity: activity.map((entry) => ({
      id: entry.id,
      action: entry.action,
      actorName: entry.actorName,
      createdAt: entry.createdAt.toISOString(),
      issue: { id: entry.issue.id, key: formatIssueKey(entry.issue.company.key, entry.issue.number), title: entry.issue.title },
    })),
    branches: byBranch
      .map((row) => {
        const branch = branchById.get(row.branchId || "");
        return { id: row.branchId || "", code: branch?.code || "", name: branch?.name || "Branch", companyKey: companyName.get(branch?.companyId || "")?.key || "", count: row._count };
      })
      .sort((a, b) => b.count - a.count),
    workload: workloadRows
      .map((row) => ({ id: row.assigneeId || "", name: userName.get(row.assigneeId || "") || "Employee", count: row._count }))
      .sort((a, b) => b.count - a.count),
    unassignedCount,
    escalatedCount,
    assigned: assigned.map(serializeCard),
    unassigned: unassigned.map(serializeCard),
    escalated: escalated.map(serializeCard),
  };
}
