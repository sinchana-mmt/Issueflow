import Link from "next/link";
import { notFound } from "next/navigation";
import { RecipientGate } from "@/components/recipient-gate";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/constants";
import { shareIssueList, withShareGate } from "@/server/share";

export const metadata = { title: "Shared issues" };

export default async function ShareHome({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await withShareGate(token, () => shareIssueList(token));
  if ("gate" in result) return <RecipientGate token={token} needsEmail={result.gate.needsEmail} needsCode={result.gate.needsCode} />;
  if ("missing" in result) notFound();
  const data = result.data;
  return (
    <main className="mx-auto min-h-screen max-w-3xl px-4 py-8">
      <p className="text-xs uppercase tracking-[0.14em] text-faint">IssueFlow</p>
      <h1 className="mt-2 text-xl font-semibold">{data.company.name}</h1>
      <p className="mb-4 text-sm text-muted">Issues for this company only.</p>
      <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-card">
        {data.issues.length === 0 ? <p className="p-4 text-sm text-muted">No issues yet.</p> : null}
        {data.issues.map((issue) => (
          <Link key={issue.id} href={`/share/${token}/issues/${issue.id}`} className="grid grid-cols-[110px_1fr_auto] gap-3 border-t border-line px-3 py-3 text-sm first:border-t-0">
            <span className="font-mono text-xs text-accent-2">{issue.key}</span>
            <span>{issue.title}</span>
            <span className="text-xs text-faint">{STATUS_LABEL[issue.status]} · {PRIORITY_LABEL[issue.priority]}</span>
          </Link>
        ))}
      </div>
    </main>
  );
}
