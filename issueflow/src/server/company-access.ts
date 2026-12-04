import { AppError } from "@/lib/errors";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { assertCan, assertCompany, audit } from "@/server/access";

/**
 * Per-employee company access. SUPERADMIN and ADMIN always see every company
 * (see lib/permissions.ts's hasFullCompanyAccess) and are not listed here —
 * granting them anything would be meaningless. Only HANDLER and VIEWER need
 * an explicit grant to see a company's dashboard and issues.
 */
export async function listCompanyAccess(actor: Actor, companyId: string) {
  assertCan(actor, "company.access.manage");
  await assertCompany(companyId);
  const [employees, grants] = await Promise.all([
    prisma.user.findMany({
      where: { role: { in: ["HANDLER", "VIEWER"] }, active: true },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.companyAccess.findMany({ where: { companyId }, select: { userId: true } }),
  ]);
  const granted = new Set(grants.map((grant) => grant.userId));
  return employees.map((employee) => ({ ...employee, hasAccess: granted.has(employee.id) }));
}

export async function grantCompanyAccess(actor: Actor, companyId: string, userId: string) {
  assertCan(actor, "company.access.manage");
  await assertCompany(companyId);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, active: true } });
  if (!user?.active || (user.role !== "HANDLER" && user.role !== "VIEWER")) {
    throw new AppError(400, "VALIDATION_ERROR", "Choose an active employee with the Handler or Viewer role");
  }
  await prisma.companyAccess.upsert({
    where: { userId_companyId: { userId, companyId } },
    update: {},
    create: { userId, companyId, grantedById: actor.id },
  });
  await audit(actor.id, "company.access.grant", "company", companyId, `${user.name} (${userId})`);
  return { granted: true };
}

export async function revokeCompanyAccess(actor: Actor, companyId: string, userId: string) {
  assertCan(actor, "company.access.manage");
  await assertCompany(companyId);
  await prisma.companyAccess.deleteMany({ where: { userId, companyId } });
  await audit(actor.id, "company.access.revoke", "company", companyId, userId);
  return { revoked: true };
}
