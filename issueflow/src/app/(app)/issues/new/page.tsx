import { redirect } from "next/navigation";
import { IssueForm } from "@/components/manage";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { dateTimeInputValue } from "@/lib/timezone";
import { branchesForCompanies } from "@/server/branches";
import { companyContext } from "@/server/companies";
import { orgTimeZone } from "@/server/settings";
import { listPeople } from "@/server/users";

export const metadata = { title: "Create issue" };

export default async function NewIssuePage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "issue.create")) redirect("/issues");
  const [context, people, timeZone] = await Promise.all([companyContext(actor), listPeople(), orgTimeZone()]);
  const active = context.companies.filter((company) => !company.archivedAt);
  const branches = await branchesForCompanies(active.map((company) => company.id));
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold tracking-tight">Create issue</h2>
      {active.length === 0 ? <p className="text-sm text-muted">Create an active customer company before opening an issue.</p> : (
        <IssueForm
          companies={context.companies}
          branches={branches}
          people={people}
          defaultCompanyId={context.companyId}
          canAssign={can(actor, "issue.assign")}
          reportedDefault={dateTimeInputValue(new Date(), timeZone)}
          timeZone={timeZone}
        />
      )}
    </div>
  );
}
