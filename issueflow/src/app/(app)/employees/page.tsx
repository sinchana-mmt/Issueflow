import Link from "next/link";
import { redirect } from "next/navigation";
import { EmployeeForm } from "@/components/manage";
import { ROLES, ROLE_LABEL, type Role } from "@/lib/constants";
import { can } from "@/lib/permissions";
import { getActor } from "@/lib/session";
import { listUsers } from "@/server/users";

export const metadata = { title: "Employees" };

export default async function EmployeesPage() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (!can(actor, "user.manage")) redirect("/");
  const users = await listUsers();
  const roles: Role[] = actor.role === "SUPERADMIN" ? [...ROLES] : ["HANDLER", "VIEWER"];
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Employees</h2>
        <p className="text-sm text-muted">Internal staff share this login. Customer companies do not get accounts here.</p>
      </div>
      {can(actor, "user.manage") ? <EmployeeForm roles={roles} /> : null}
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full text-left text-sm">
          <thead className="bg-sidebar text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Role</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-t border-line">
                <td className="px-3 py-2"><Link className="text-accent-2" href={`/employees/${user.id}`}>{user.name}</Link></td>
                <td className="px-3 py-2 text-muted">{user.email}</td>
                <td className="px-3 py-2">{ROLE_LABEL[user.role] || user.role}</td>
                <td className="px-3 py-2">{user.active ? "Active" : "Inactive"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
