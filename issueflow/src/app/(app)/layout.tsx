import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { hasFullCompanyAccess } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { companyContext } from "@/server/companies";
import { listNotifications } from "@/server/reminders";
import { storageStatus } from "@/server/storage";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  const [notes, context, storage] = await Promise.all([
    listNotifications(actor),
    companyContext(actor),
    hasFullCompanyAccess(actor) ? storageStatus(actor) : Promise.resolve(null),
  ]);
  return (
    <Shell actor={actor} unread={notes.unread} companies={context.companies} companyId={context.companyId}>
      {storage && storage.low.length > 0 ? (
        <div role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
          Low disk space: {storage.low.map((item) => `${item.label} ${item.freePercent}% free (${(item.freeBytes / 1024 ** 3).toFixed(1)} GB)`).join(", ")}.
          {" "}Free up space or move the data folder to a bigger disk (see README, Storage).
        </div>
      ) : null}
      {children}
    </Shell>
  );
}
