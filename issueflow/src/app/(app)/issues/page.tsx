import Link from "next/link";
import { redirect } from "next/navigation";
import { ImportIssues } from "@/components/import-issues";
import { IssueRowActions } from "@/components/issue-row-actions";
import { SelectedExport } from "@/components/selected-export";
import { PriorityBadge, StatusBadge } from "@/components/ui";
import { ISSUE_STATUSES, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { parseIssueQuery } from "@/lib/issue-query";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { localDate, localDateTime } from "@/lib/timezone";
import { branchesForCompanies } from "@/server/branches";
import { companyContext } from "@/server/companies";
import { listIssues } from "@/server/issues";
import { orgTimeZone } from "@/server/settings";
import { listPeople } from "@/server/users";

export const metadata = { title: "Issues" };

export default async function IssuesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const params = await searchParams;
  const context = await companyContext(actor);
  const query = parseIssueQuery(params, { companyId: context.companyId || undefined });
  const [result, people, timeZone, branches] = await Promise.all([
    listIssues(actor, query),
    listPeople(),
    orgTimeZone(),
    branchesForCompanies(query.companyId ? [query.companyId] : context.companies.map((company) => company.id)),
  ]);
  const companyKey = new Map(context.companies.map((company) => [company.id, company.key]));
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canDeleteIssues = can(actor, "issue.archive");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Issues</h2>
          <p className="text-sm text-muted">Issue IDs look like ACME-0001: the company code plus the next number for that company.</p>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-sm text-muted">{result.total} matching</p>
          {can(actor, "export") ? (
            <span className="flex flex-wrap items-center gap-3 text-xs">
              <a className="text-accent-2" href={`/api/v1/exports/issues.csv?${exportQuery(params)}`}>CSV</a>
              <a className="text-accent-2" href={`/api/v1/exports/issues.json?${exportQuery(params)}`}>JSON</a>
              <a className="text-accent-2" href={`/api/v1/exports/issues.xlsx?${exportQuery(params)}`}>Excel</a>
              <SelectedExport />
            </span>
          ) : null}
        </div>
      </div>
      {can(actor, "issue.import") && context.companies.some((company) => !company.archivedAt) ? (
        <ImportIssues
          companies={context.companies.filter((company) => !company.archivedAt).map(({ id, name, key }) => ({ id, name, key }))}
          defaultCompanyId={context.companyId}
        />
      ) : null}
      <form className="grid gap-2 rounded-xl border border-line bg-panel p-3 shadow-card md:grid-cols-4" action="/issues">
        <input name="q" defaultValue={query.q || ""} placeholder="Search id, title, company, people" className="h-10 rounded-md border border-line bg-canvas px-3 text-sm md:col-span-2" />
        <select name="companyId" defaultValue={query.companyId || "all"} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="all">All companies</option>
          {context.companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
        </select>
        <select name="branchId" defaultValue={query.branchId || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Branch">
          <option value="">Any branch</option>
          <option value="none">No branch</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{query.companyId ? "" : `${companyKey.get(branch.companyId) || ""} · `}{branch.code} {branch.name !== branch.code ? `(${branch.name})` : ""}</option>)}
        </select>
        <select name="status" defaultValue={query.status[0] || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="">Any status</option>
          {ISSUE_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
        </select>
        <select name="priority" defaultValue={query.priority[0] || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="">Any priority</option>
          {PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABEL[priority]}</option>)}
        </select>
        <select name="assigneeId" defaultValue={query.mine ? actor.id : query.unassigned ? "unassigned" : query.assigneeId || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="">Any assignee</option>
          <option value="unassigned">Unassigned</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
        <select name="reporterId" defaultValue={query.reporterId || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="">Any reporter</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
        <select name="escalatedToId" defaultValue={query.escalatedToId || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="">Any escalation</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
        <input name="createdFrom" type="date" defaultValue={query.createdFrom || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Reported from" title="Reported from" />
        <input name="createdTo" type="date" defaultValue={query.createdTo || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Reported to" title="Reported to" />
        <input name="closedFrom" type="date" defaultValue={query.closedFrom || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Closed from" title="Closed from" />
        <input name="closedTo" type="date" defaultValue={query.closedTo || ""} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Closed to" title="Closed to" />
        <select name="sort" defaultValue={query.sort} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="updatedAt">Updated</option>
          <option value="reportedAt">Reported</option>
          <option value="priority">Priority</option>
          <option value="dueDate">Due date</option>
        </select>
        <select name="archived" defaultValue={query.archived} className="h-10 rounded-md border border-line bg-canvas px-2 text-sm">
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </select>
        <button className="h-10 rounded-md bg-accent px-3 text-sm font-medium text-on-accent" type="submit">Apply</button>
      </form>
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-sidebar text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2"><span className="sr-only">Select</span></th>
              <th className="px-3 py-2">Issue</th>
              <th className="px-3 py-2">Company</th>
              <th className="px-3 py-2">Branch</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Priority</th>
              <th className="px-3 py-2">Assignee</th>
              <th className="px-3 py-2">Reported</th>
              <th className="px-3 py-2">Updated</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {result.issues.length === 0 ? (
              <tr><td className="px-3 py-6 text-muted" colSpan={10}>No issues match these filters.</td></tr>
            ) : null}
            {result.issues.map((issue) => (
              <tr key={issue.id} className="border-t border-line">
                <td className="px-3 py-3"><input data-issue-select type="checkbox" value={issue.id} aria-label={`Select ${issue.key}`} /></td>
                <td className="px-3 py-3">
                  <Link href={`/issues/${issue.id}`} className="font-mono text-xs text-accent-2">{issue.key}</Link>
                  <div className="truncate font-medium">{issue.title}</div>
                </td>
                <td className="px-3 py-3 text-muted">{issue.company.name}</td>
                <td className="px-3 py-3 text-muted" title={issue.branch?.name}>{issue.branch?.code || "-"}</td>
                <td className="px-3 py-3"><StatusBadge status={issue.status} /></td>
                <td className="px-3 py-3"><PriorityBadge priority={issue.priority} /></td>
                <td className="px-3 py-3">{issue.assignee?.name || "Unassigned"}</td>
                <td className="px-3 py-3 text-muted" title={localDateTime(issue.reportedAt, timeZone)}>{localDate(issue.reportedAt, timeZone)}</td>
                <td className="px-3 py-3 text-muted">{localDate(issue.updatedAt, timeZone)}</td>
                <td className="px-3 py-3">
                  <IssueRowActions
                    issueId={issue.id}
                    issueKey={issue.key}
                    title={issue.title}
                    canDelete={canDeleteIssues}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted">Page {result.page} of {pages}</span>
        <div className="flex gap-2">
          {result.page > 1 ? <Link className="rounded-md border border-line px-3 py-1" href={pageHref(params, result.page - 1)}>Previous</Link> : null}
          {result.page < pages ? <Link className="rounded-md border border-line px-3 py-1" href={pageHref(params, result.page + 1)}>Next</Link> : null}
        </div>
      </div>
    </div>
  );
}

function exportQuery(params: Record<string, string | string[] | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || key === "page") continue;
    search.set(key, Array.isArray(value) ? value[0] : value);
  }
  if (!search.has("archived")) search.set("archived", "active");
  return search.toString();
}

function pageHref(params: Record<string, string | string[] | undefined>, page: number) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" || value == null) continue;
    search.set(key, Array.isArray(value) ? value[0] : value);
  }
  search.set("page", String(page));
  return `/issues?${search.toString()}`;
}
