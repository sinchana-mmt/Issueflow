import Link from "next/link";
import { redirect } from "next/navigation";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { companyContext } from "@/server/companies";
import { reportSummary } from "@/server/reports";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "report.read")) redirect("/");
  const context = await companyContext(actor);
  const data = await reportSummary(actor, context.companyId || undefined);
  const company = context.companyId ? `&companyId=${context.companyId}` : "";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Reports</h2>
          <p className="text-sm text-muted">Figures follow the company selected in the header.</p>
        </div>
        {can(actor, "export") ? (
          <div className="flex gap-2 text-sm">
            <a className="rounded-md border border-line px-3 py-2" href={`/api/v1/exports/issues.csv?archived=active${company}`}>CSV</a>
            <a className="rounded-md border border-line px-3 py-2" href={`/api/v1/exports/issues.json?archived=active${company}`}>JSON</a>
            <a className="rounded-md border border-line px-3 py-2" href={`/api/v1/exports/issues.xlsx?archived=active${company}`}>Excel</a>
          </div>
        ) : null}
      </div>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ["Total", data.counts.total],
          ["Open", data.counts.open],
          ["Pending", data.counts.pending],
          ["In progress", data.counts.inProgress],
          ["Closed", data.counts.closed],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-md border border-line bg-panel px-4 py-3">
            <div className="text-xs text-faint">{label}</div>
            <div className="text-2xl font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Table title="By status" rows={data.status.map((row) => [STATUS_LABEL[row.status], String(row.count)])} />
        <Table title="By priority" rows={data.priority.map((row) => [PRIORITY_LABEL[row.priority], String(row.count)])} />
        <Table title="By customer company" rows={data.companies.map((row) => [row.name, String(row.count)])} />
        <Table title="Employee workload" rows={data.workload.map((row) => [row.name, String(row.count)])} />
        <Table title="Volume and resolution" rows={data.resolution.map((row) => [row.month, `${row.opened} opened · ${row.closed} closed`])} />
        <section className="rounded-xl border border-line bg-panel p-4 shadow-card text-sm">
          <h3 className="font-medium">Queues</h3>
          <p className="mt-2 text-muted">Unassigned open issues: {data.unassignedCount}</p>
          <p className="text-muted">Escalated open issues: {data.escalatedCount}</p>
          <p className="mt-3 text-xs text-faint">Exports include issue rows and related history. Attachment files are not included. Selections larger than 5,000 issues need a narrower filter.</p>
          <Link className="mt-3 inline-block text-accent-2" href="/issues">Filter issues before exporting</Link>
        </section>
      </div>
    </div>
  );
}

function Table({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="mt-3 space-y-1 text-sm">
        {rows.length === 0 ? <p className="text-muted">No rows.</p> : null}
        {rows.map((row) => (
          <div key={row.join("-")} className="flex justify-between gap-3 border-t border-line py-1">
            <span className="truncate">{row[0]}</span>
            <span className="text-muted">{row[1]}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
