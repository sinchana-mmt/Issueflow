import Link from "next/link";
import { redirect } from "next/navigation";
import { CompanyForm } from "@/components/manage";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { listCompanies } from "@/server/companies";

export const metadata = { title: "Customer companies" };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "company.manage")) redirect("/");
  const { q } = await searchParams;
  const companies = await listCompanies(q || "", actor);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Customer companies</h2>
        <p className="text-sm text-muted">Companies are records in this system. They are not separate logins or deployments.</p>
      </div>
      <form className="flex gap-2" action="/companies">
        <input name="q" defaultValue={q || ""} placeholder="Search name, code, or Comp ID" className="h-10 w-full max-w-md rounded-md border border-line bg-panel px-3 text-sm" />
        <button className="h-10 rounded-md bg-accent px-3 text-sm text-on-accent" type="submit">Search</button>
      </form>
      {can(actor, "company.manage") ? <CompanyForm /> : null}
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full text-left text-sm">
          <thead className="bg-sidebar text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Comp ID</th>
              <th className="px-3 py-2">Company</th>
              <th className="px-3 py-2">Code</th>
              <th className="px-3 py-2">Issues</th>
              <th className="px-3 py-2">State</th>
            </tr>
          </thead>
          <tbody>
            {companies.length === 0 ? <tr><td className="px-3 py-6 text-muted" colSpan={5}>No companies yet.</td></tr> : null}
            {companies.map((company) => (
              <tr key={company.id} className="border-t border-line">
                <td className="px-3 py-2 font-mono text-xs">{company.compId}</td>
                <td className="px-3 py-2"><Link className="text-accent-2" href={`/companies/${company.id}`}>{company.name}</Link></td>
                <td className="px-3 py-2">{company.key}</td>
                <td className="px-3 py-2">{company.issueCount}</td>
                <td className="px-3 py-2">{company.archivedAt ? "Archived" : "Active"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
