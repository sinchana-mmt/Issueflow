import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BranchPanel, CompanyAccessPanel, CompanyEditor, RevokeShare, ShareForm, ShareRecipients } from "@/components/manage";
import { SHARE_LABEL, STATUS_LABEL } from "@/lib/constants";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { localDate, localDateTime } from "@/lib/timezone";
import { listBranches } from "@/server/branches";
import { getCompany } from "@/server/companies";
import { orgTimeZone } from "@/server/settings";
import { listCompanyAccess } from "@/server/company-access";

export const metadata = { title: "Company" };

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const { id } = await params;
  const company = await getCompany(id, actor).catch(() => null);
  if (!company) notFound();
  const canManageAccess = can(actor, "company.access.manage");
  const [access, branches, timeZone] = await Promise.all([
    canManageAccess ? listCompanyAccess(actor, id) : Promise.resolve([]),
    listBranches(actor, id),
    orgTimeZone(),
  ]);
  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-xs text-faint">{company.compId} · {company.key}</p>
        <h2 className="text-xl font-semibold">{company.name}</h2>
        <p className="text-sm text-muted">{company.archivedAt ? "Archived" : "Active"} · {company.issueCount} issues · created {localDate(company.createdAt, timeZone)}{company.createdBy ? ` by ${company.createdBy.name}` : ""}</p>
      </div>
      {company.description ? <p className="text-sm text-muted">{company.description}</p> : null}
      {company.contact ? <p className="text-sm text-muted">Contact: {company.contact}</p> : null}
      {can(actor, "company.manage") ? <CompanyEditor company={company} /> : null}
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Branches</h3>
        <p className="text-xs text-muted">Sites or plants of this customer, such as K-01. Issues can name a branch; lists, filters, exports and the dashboard group by it.</p>
        <BranchPanel companyId={company.id} branches={branches} canManage={can(actor, "company.manage")} />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-medium">Issue history</h3>
        <div className="rounded-md border border-line">
          {company.issues.length === 0 ? <p className="p-4 text-sm text-muted">No issues for this company.</p> : null}
          {company.issues.map((issue) => (
            <Link key={issue.id} href={`/issues/${issue.id}`} className="grid grid-cols-[100px_1fr_auto] gap-3 border-t border-line px-3 py-2 text-sm first:border-t-0">
              <span className="font-mono text-xs text-accent-2">{issue.key}</span>
              <span className="truncate">{issue.title}</span>
              <span className="text-xs text-faint">{STATUS_LABEL[issue.status]}</span>
            </Link>
          ))}
        </div>
      </section>
      {canManageAccess ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Employee access</h3>
          <p className="text-xs text-muted">Handlers and viewers see only companies granted here. Admins and super admins always see every company.</p>
          <CompanyAccessPanel companyId={company.id} employees={access} />
        </section>
      ) : null}
      {can(actor, "share.manage") ? (
        <section className="space-y-3">
          <h3 className="text-sm font-medium">Share links</h3>
          <ShareForm companyId={company.id} />
          <div className="space-y-2">
            {company.shareLinks.length === 0 ? <p className="text-sm text-muted">No share links.</p> : null}
            {company.shareLinks.map((link) => (
              <div key={link.id} className="rounded-md border border-line px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{SHARE_LABEL[link.permission]} · {link.revokedAt ? "Revoked" : link.expiresAt ? `Expires ${localDateTime(link.expiresAt, timeZone)}` : "No expiry"} · {link.createdBy}</span>
                  {!link.revokedAt ? <RevokeShare id={link.id} /> : null}
                </div>
                {!link.revokedAt ? <ShareRecipients linkId={link.id} recipients={link.recipients} /> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
