import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EmployeeEditor } from "@/components/manage";
import { ROLES, ROLE_LABEL, STATUS_LABEL, type Role } from "@/lib/constants";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { getEmployee } from "@/server/users";

export const metadata = { title: "Employee" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "user.manage")) redirect("/");
  const { id } = await params;
  const employee = await getEmployee(actor, id).catch(() => null);
  if (!employee) notFound();
  const roles: Role[] = actor.role === "SUPERADMIN" ? [...ROLES] : ["HANDLER", "VIEWER"];
  const canEdit = actor.id !== employee.id && can(actor, "user.manage") && (actor.role === "SUPERADMIN" || (employee.role !== "SUPERADMIN" && employee.role !== "ADMIN"));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">{employee.name}</h2>
        <p className="text-sm text-muted">{employee.email} · {ROLE_LABEL[employee.role] || employee.role} · {employee.active ? "Active" : "Inactive"}</p>
      </div>
      {canEdit ? <EmployeeEditor user={employee} roles={roles} canDelete /> : null}
      <section className="rounded-md border border-line">
        <h3 className="px-3 py-2 text-sm font-medium">Open assigned issues</h3>
        {employee.assigned.length === 0 ? <p className="px-3 py-4 text-sm text-muted">No open assignments.</p> : null}
        {employee.assigned.map((issue) => (
          <Link key={issue.id} href={`/issues/${issue.id}`} className="grid grid-cols-[100px_1fr_auto] gap-3 border-t border-line px-3 py-2 text-sm">
            <span className="font-mono text-xs text-accent-2">{issue.key}</span>
            <span>{issue.title}</span>
            <span className="text-xs text-faint">{STATUS_LABEL[issue.status]}</span>
          </Link>
        ))}
      </section>
    </div>
  );
}
