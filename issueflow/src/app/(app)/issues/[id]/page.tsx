import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IssueActions } from "@/components/issue-actions";
import { DescriptionEditor } from "@/components/markdown-editor";
import { PriorityBadge, StatusBadge } from "@/components/ui";
import { ACTIVITY_LABEL } from "@/lib/constants";
import { renderMarkdown } from "@/lib/markdown";
import { can, canChangeStatus, canEditIssue } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { localDate, localDateTime } from "@/lib/timezone";
import { branchesForCompanies } from "@/server/branches";
import { getIssue } from "@/server/issues";
import { orgTimeZone } from "@/server/settings";
import { listPeople } from "@/server/users";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const actor = await getActor();
    if (!actor) return { title: "Issue" };
    const issue = await getIssue(id, actor);
    return { title: `${issue.key} · ${issue.title}` };
  } catch {
    return { title: "Issue" };
  }
}

export default async function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const { id } = await params;
  const loaded = await Promise.all([getIssue(id, actor), listPeople(), orgTimeZone()]).catch(() => null);
  if (!loaded) notFound();
  const [issue, people, timeZone] = loaded;
  const branches = await branchesForCompanies([issue.company.id]);
  const descriptionHtml = renderMarkdown(issue.description);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-sm text-accent-2">{issue.key}</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">{issue.title}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span>{issue.company.name}{issue.branch ? ` · ${issue.branch.code}${issue.branch.name !== issue.branch.code ? ` (${issue.branch.name})` : ""}` : ""}</span>
            <StatusBadge status={issue.status} />
            <PriorityBadge priority={issue.priority} />
          </div>
        </div>
        <Link href="/issues" className="text-sm text-accent-2">Back to issues</Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          {canEditIssue(actor, issue) ? <DescriptionEditor issueId={issue.id} html={descriptionHtml} /> : (
            <article className="markdown rounded-xl border border-line bg-panel p-4 text-sm shadow-card" dangerouslySetInnerHTML={{ __html: descriptionHtml || "<p class='text-faint'>No description.</p>" }} />
          )}
          <IssueActions
            issue={issue}
            people={people}
            canEdit={canEditIssue(actor, issue)}
            canStatus={canChangeStatus(actor, issue)}
            canAssign={can(actor, "issue.assign")}
            canEscalate={can(actor, "issue.escalate")}
            canDelete={can(actor, "issue.archive")}
            canComment={can(actor, "comment.create")}
            canUpload={can(actor, "attachment.upload")}
            actorId={actor.id}
            canDeleteAny={can(actor, "comment.delete")}
            canDeleteFiles={can(actor, "attachment.delete")}
            branches={branches}
            timeZone={timeZone}
          />
        </div>
        <aside className="space-y-4">
          <section className="rounded-xl border border-line bg-panel p-4 shadow-card text-sm">
            <h3 className="font-medium">Details</h3>
            <dl className="mt-3 space-y-2 text-muted">
              <div>Reported: {localDateTime(issue.reportedAt, timeZone)}</div>
              <div>Branch: {issue.branch ? `${issue.branch.code} · ${issue.branch.name}` : "None"}</div>
              <div>Reporter: {issue.reporter.name}</div>
              <div>Assignee: {issue.assignee?.name || "Unassigned"}</div>
              <div>Escalated to: {issue.escalatedTo?.name || "Nobody"}</div>
              <div>Due: {issue.dueDate || "None"}</div>
              <div>Closed: {issue.closedAt ? localDate(issue.closedAt, timeZone) : "Open"}</div>
              <div>Updated: {localDateTime(issue.updatedAt, timeZone)}</div>
            </dl>
          </section>
          <History title="Assignment history" empty="No assignment changes." rows={issue.assignments.map((row) => `${localDateTime(row.createdAt, timeZone)} · ${row.actorName}: ${row.fromName} → ${row.toName}`)} />
          <History title="Escalations" empty="No escalations." rows={issue.escalations.map((row) => `${localDateTime(row.createdAt, timeZone)} · ${row.toName}: ${row.reason}`)} />
          <History title="Activity" empty="No activity." rows={issue.activity.map((row) => `${localDateTime(row.createdAt, timeZone)} · ${row.actorName} ${ACTIVITY_LABEL[row.action] || row.action}`)} />
        </aside>
      </div>
    </div>
  );
}

function History({ title, empty, rows }: { title: string; empty: string; rows: string[] }) {
  return (
    <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="mt-3 space-y-2 text-xs text-muted">
        {rows.length === 0 ? <p>{empty}</p> : rows.map((row) => <p key={row}>{row}</p>)}
      </div>
    </section>
  );
}
