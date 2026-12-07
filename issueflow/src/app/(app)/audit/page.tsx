import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { localDateTime } from "@/lib/timezone";
import { orgTimeZone } from "@/server/settings";

export const metadata = { title: "Audit history" };

export default async function AuditPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "audit.read")) redirect("/");
  const rows = await prisma.adminAudit.findMany({
    include: { actor: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const timeZone = await orgTimeZone();
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Audit history</h2>
        <p className="text-sm text-muted">Administrative changes. Issue activity stays on each issue.</p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full text-left text-sm">
          <thead className="bg-sidebar text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2">Actor</th>
              <th className="px-3 py-2">Action</th>
              <th className="px-3 py-2">Target</th>
              <th className="px-3 py-2">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td className="px-3 py-6 text-muted" colSpan={5}>No administrative events yet.</td></tr> : null}
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-line">
                <td className="px-3 py-2 text-muted">{localDateTime(row.createdAt, timeZone)}</td>
                <td className="px-3 py-2">{row.actorName || row.actor?.name || "Removed"}</td>
                <td className="px-3 py-2">{row.action}</td>
                <td className="px-3 py-2">{row.targetType}</td>
                <td className="px-3 py-2 text-muted">{row.metadata}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
