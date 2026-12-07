import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/session";
import { branchesForCompanies } from "@/server/branches";
import { companyContext } from "@/server/companies";
import { getDashboard } from "@/server/dashboard";
import { StatusPie } from "@/components/status-pie";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const params = await searchParams;
  const context = await companyContext(actor);
  // Branches belong to one company, so the branch filter appears once a company is selected in the header.
  const branches = context.companyId ? await branchesForCompanies([context.companyId]) : [];
  const branchId = typeof params.branchId === "string" && (params.branchId === "none" || branches.some((branch) => branch.id === params.branchId)) ? params.branchId : "";
  const data = await getDashboard(actor, context.companyId || undefined, branchId || undefined);
  const company = context.companies.find((item) => item.id === context.companyId);
  const branch = branches.find((item) => item.id === branchId);
  // The swatch on each tile is the same colour that status gets in the pie, so
  // colour stays tied to the status and not to the tile's position.
  const cards: { label: string; value: number; swatch?: string }[] = [
    { label: "Total Issues", value: data.counts.total },
    { label: "Open Issues", value: data.counts.open, swatch: "var(--chart-open)" },
    { label: "Pending Issues", value: data.counts.pending, swatch: "var(--chart-pending)" },
    { label: "In Progress Issues", value: data.counts.inProgress, swatch: "var(--chart-progress)" },
    { label: "Closed Issues", value: data.counts.closed, swatch: "var(--chart-closed)" },
  ];
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Dashboard</h2>
        <p className="text-sm text-muted">{company ? company.name : "All customer companies"}{branch ? ` · ${branch.code}` : branchId === "none" ? " · no branch" : ""}.</p>
        {branches.length > 0 ? (
          <form action="/" className="mt-2 flex items-center gap-2 text-sm">
            <select name="branchId" defaultValue={branchId} className="h-9 rounded-md border border-line bg-canvas px-2 text-sm" aria-label="Branch">
              <option value="">All branches</option>
              <option value="none">No branch</option>
              {branches.map((item) => <option key={item.id} value={item.id}>{item.code}{item.name !== item.code ? ` · ${item.name}` : ""}</option>)}
            </select>
            <button type="submit" className="h-9 rounded-md border border-line px-3">Apply</button>
          </form>
        ) : null}
      </div>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map((card) => (
          <div key={card.label} className="rounded-xl border border-line bg-panel px-4 py-4 shadow-card">
            <div className="flex items-center gap-2">
              {card.swatch ? (
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: card.swatch }} aria-hidden />
              ) : null}
              <div className="text-xs font-medium uppercase tracking-wide text-muted">{card.label}</div>
            </div>
            <div className="mt-2 text-3xl font-semibold tabular-nums">{card.value}</div>
          </div>
        ))}
      </section>
      <section className="grid gap-4 lg:grid-cols-3">
        <StatusPie slices={data.status} />
        <Bars title="Priority" rows={data.priority.map((row) => ({ label: PRIORITY_LABEL[row.priority], count: row.count }))} />
        <Bars title="Customer companies" rows={data.companies.map((row) => ({ label: row.name, count: row.count }))} />
      </section>
      <section className="grid gap-4 lg:grid-cols-2">
        <IssueList title="Recent issues" empty="No issues yet." rows={data.recent} />
        <div className="rounded-xl border border-line bg-panel p-4 shadow-card">
          <h3 className="text-sm font-semibold">Recent activity</h3>
          <div className="mt-3 space-y-2">
            {data.activity.length === 0 ? <p className="text-sm text-faint">No activity yet.</p> : null}
            {data.activity.map((entry) => (
              <Link key={entry.id} href={`/issues/${entry.issue.id}`} className="block rounded-md px-2 py-2 hover:bg-panel-2">
                <div className="text-sm">{entry.actorName} · {entry.action.replaceAll("_", " ").toLowerCase()}</div>
                <div className="text-xs text-faint">{entry.issue.key} · {entry.issue.title}</div>
              </Link>
            ))}
          </div>
        </div>
        {data.branches.length > 0 ? (
          <Bars title="Branches" rows={data.branches.map((row) => ({ label: `${company ? "" : `${row.companyKey} · `}${row.code}${row.name !== row.code ? ` (${row.name})` : ""}`, count: row.count }))} />
        ) : null}
        <Bars title="Employee workload" rows={data.workload.map((row) => ({ label: row.name, count: row.count }))} />
        <IssueList title="Assigned to me" empty="Nothing is assigned to you." rows={data.assigned} />
        <IssueList title={`Unassigned (${data.unassignedCount})`} empty="Every open issue has an assignee." rows={data.unassigned} />
        <IssueList title={`Escalated (${data.escalatedCount})`} empty="No escalated issues." rows={data.escalated} />
      </section>
    </div>
  );
}

function Bars({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <div className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-3 space-y-2">
        {rows.length === 0 ? <p className="text-sm text-faint">No data.</p> : null}
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[1fr_auto] items-center gap-3 text-sm">
            <div>
              <div className="mb-1 flex justify-between text-xs text-muted"><span className="truncate">{row.label}</span></div>
              <div className="h-1.5 rounded-full bg-panel-2"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(row.count / max) * 100}%` }} /></div>
            </div>
            <span className="tabular-nums text-muted">{row.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function IssueList({ title, empty, rows }: { title: string; empty: string; rows: { id: string; key: string; title: string; status: string }[] }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-3 space-y-1">
        {rows.length === 0 ? <p className="text-sm text-faint">{empty}</p> : null}
        {rows.map((row) => (
          <Link key={row.id} href={`/issues/${row.id}`} className="grid grid-cols-[92px_1fr_auto] items-center gap-3 rounded-md px-2 py-2 hover:bg-panel-2">
            <span className="font-mono text-xs text-accent-2">{row.key}</span>
            <span className="truncate text-sm">{row.title}</span>
            <span className="text-xs text-faint">{STATUS_LABEL[row.status]}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
