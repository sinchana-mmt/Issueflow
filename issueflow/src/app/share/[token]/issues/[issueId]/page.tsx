import Link from "next/link";
import { notFound } from "next/navigation";
import { RecipientGate } from "@/components/recipient-gate";
import { ShareComposer } from "@/components/share-panel";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { renderMarkdown } from "@/lib/markdown";
import { localDateTime } from "@/lib/timezone";
import { orgTimeZone } from "@/server/settings";
import { shareIssue, withShareGate } from "@/server/share";

export default async function SharedIssuePage({ params }: { params: Promise<{ token: string; issueId: string }> }) {
  const { token, issueId } = await params;
  const result = await withShareGate(token, () => shareIssue(token, issueId));
  if ("gate" in result) return <RecipientGate token={token} needsEmail={result.gate.needsEmail} needsCode={result.gate.needsCode} />;
  if ("missing" in result) notFound();
  const data = result.data;
  const html = renderMarkdown(data.issue.description);
  const timeZone = await orgTimeZone();
  return (
    <main className="mx-auto min-h-screen max-w-3xl space-y-4 bg-canvas px-4 py-8">
      <Link href={`/share/${token}`} className="text-sm text-accent-2">All {data.company.name} issues</Link>
      <div>
        <p className="font-mono text-xs text-accent-2">{data.issue.key}</p>
        <h1 className="text-xl font-semibold">{data.issue.title}</h1>
        <p className="text-sm text-muted">{STATUS_LABEL[data.issue.status]} · {PRIORITY_LABEL[data.issue.priority]} · {data.issue.assignee}</p>
      </div>
      <article className="markdown rounded-xl border border-line bg-panel p-4 text-sm shadow-card" dangerouslySetInnerHTML={{ __html: html || "<p>No description.</p>" }} />
      <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
        <h2 className="text-sm font-medium">Comments</h2>
        <div className="mt-3 space-y-3">
          {data.issue.comments.length === 0 ? <p className="text-sm text-faint">No comments.</p> : null}
          {data.issue.comments.map((comment) => (
            <article
              key={comment.id}
              className={comment.fromTeam ? "rounded-lg border border-accent/30 bg-accent/5 p-3" : "rounded-lg border border-line p-3"}
            >
              <p className="text-xs text-faint">
                {comment.authorName}
                {comment.fromTeam ? " · Support team" : ""}
                {" · "}
                {localDateTime(comment.createdAt, timeZone)}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{comment.body}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="rounded-xl border border-line bg-panel p-4 shadow-card">
        <h2 className="text-sm font-medium">Attachments</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {data.issue.attachments.length === 0 ? <li className="text-faint">No attachments.</li> : null}
          {data.issue.attachments.map((file) => (
            <li key={file.id}><a className="text-accent-2" href={`/api/share/${token}/attachments/${file.id}`}>{file.fileName}</a> <span className="text-xs text-faint">{file.uploadedByName}</span></li>
          ))}
        </ul>
      </section>
      <ShareComposer token={token} issueId={data.issue.id} canComment={data.permission !== "READ"} canUpload={data.permission === "UPLOAD"} askName={data.askName} />
    </main>
  );
}
