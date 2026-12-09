import { hashPassword } from "better-auth/crypto";
import { headers } from "next/headers";
import { ROLES, type Role } from "@/lib/constants";
import { workEmail } from "@/lib/email";
import { AppError, forbidden } from "@/lib/errors";
import { can, type Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { passwordChangeSchema, userCreateSchema, userPatchSchema, parseBody } from "@/lib/validators";
import { assertCan, audit, issueCompanyScopeWhere } from "@/server/access";
import { formatIssueKey } from "@/lib/keys";

const publicUser = {
  id: true,
  name: true,
  email: true,
  role: true,
  active: true,
  createdAt: true,
} as const;

export async function listPeople() {
  const users = await prisma.user.findMany({
    where: { active: true },
    select: { id: true, name: true, email: true, role: true },
    orderBy: { name: "asc" },
  });
  return users;
}

export async function listUsers() {
  const users = await prisma.user.findMany({
    select: publicUser,
    orderBy: { name: "asc" },
  });
  return users.map(serializeUser);
}

/**
 * One employee's profile. The open-issue list is limited to issues the caller
 * may open (same scope as issue lists), and the company-grant list is shown
 * only to the employee themselves or to someone who manages company access.
 */
export async function getEmployee(actor: Actor, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: publicUser });
  if (!user) throw new AppError(404, "NOT_FOUND", "Employee not found");
  const issues = await prisma.issue.findMany({
    where: { AND: [{ assigneeId: userId, archivedAt: null, status: { not: "CLOSED" } }, issueCompanyScopeWhere(actor)] },
    include: { company: { select: { key: true } } },
    orderBy: { updatedAt: "desc" },
    take: 30,
  });
  // Admin/Superadmin always see every company (see hasFullCompanyAccess), so
  // this list is only meaningful — and only shown — for Handler/Viewer.
  const mayViewGrants = actor.id === user.id || can(actor, "company.access.manage");
  const grants =
    mayViewGrants && (user.role === "HANDLER" || user.role === "VIEWER")
      ? await prisma.companyAccess.findMany({
          where: { userId },
          include: { company: { select: { id: true, name: true, key: true } } },
          orderBy: { company: { name: "asc" } },
        })
      : [];
  return {
    ...serializeUser(user),
    assigned: issues.map((issue) => ({
      id: issue.id,
      key: formatIssueKey(issue.company.key, issue.number),
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
    })),
    accessibleCompanies: grants.map((grant) => ({ id: grant.company.id, name: grant.company.name, key: grant.company.key })),
  };
}

export async function provisionUser(input: { name: string; email: string; password: string; role: Role }) {
  const email = workEmail(input.email);
  if (!email) throw new AppError(400, "VALIDATION_ERROR", "Use a real company email address");
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new AppError(409, "CONFLICT", "A user with that email already exists");
  const id = crypto.randomUUID();
  const password = await hashPassword(input.password);
  const now = new Date();
  const user = await prisma.user.create({
    data: {
      id,
      name: input.name,
      email,
      emailVerified: true,
      role: input.role,
      active: true,
      createdAt: now,
      updatedAt: now,
      accounts: {
        create: {
          id: crypto.randomUUID(),
          accountId: id,
          providerId: "credential",
          password,
          createdAt: now,
          updatedAt: now,
        },
      },
    },
    select: publicUser,
  });
  return serializeUser(user);
}

export async function createUser(actor: Actor, body: unknown) {
  assertCan(actor, "user.manage");
  const input = parseBody(userCreateSchema, body);
  if (!assignableRole(actor, input.role)) throw forbidden();
  const user = await provisionUser(input);
  await audit(actor.id, "user.create", "user", user.id, `${user.email} ${user.role}`);
  return user;
}

export async function updateUser(actor: Actor, userId: string, body: unknown) {
  const input = parseBody(userPatchSchema, body);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, "NOT_FOUND", "Employee not found");
  const self = actor.id === user.id;
  if (!self) assertCan(actor, "user.manage");
  if (!self && (user.role === "ADMIN" || user.role === "SUPERADMIN") && actor.role !== "SUPERADMIN") throw forbidden();
  if (self && (input.role || input.active === false)) {
    throw new AppError(400, "VALIDATION_ERROR", "You cannot change your own role or deactivate yourself");
  }
  if (input.role && input.role !== user.role) {
    if (!can(actor, "user.role") && !assignableRole(actor, input.role)) throw forbidden();
    if (!assignableRole(actor, input.role) || !assignableRole(actor, user.role as Role)) throw forbidden();
  }
  if ((input.role === "SUPERADMIN" || user.role === "SUPERADMIN") && actor.role !== "SUPERADMIN") throw forbidden();
  if (input.active === false && user.role === "SUPERADMIN") await assertNotLastSuperAdmin(user.id);
  let email: string | undefined;
  if (input.email && !self) {
    const next = workEmail(input.email);
    if (!next) throw new AppError(400, "VALIDATION_ERROR", "Use a real company email address");
    email = next;
  }
  if (self && input.email) {
    const next = workEmail(input.email);
    if (!next) throw new AppError(400, "VALIDATION_ERROR", "Use a real company email address");
    email = next;
  }
  if (email && email !== user.email) {
    const taken = await prisma.user.findUnique({ where: { email } });
    if (taken) throw new AppError(409, "CONFLICT", "A user with that email already exists");
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { name: input.name, email, role: input.role, active: input.active },
    select: publicUser,
  });
  if (!self) {
    await audit(actor.id, input.active === false ? "user.deactivate" : "user.update", "user", user.id, `${updated.email} ${updated.role}`);
  }
  return serializeUser(updated);
}

export async function deleteUser(actor: Actor, userId: string) {
  assertCan(actor, "user.manage");
  if (actor.id === userId) throw new AppError(400, "VALIDATION_ERROR", "You cannot delete your own account");
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, "NOT_FOUND", "Employee not found");
  if (user.role === "SUPERADMIN") {
    if (actor.role !== "SUPERADMIN") throw forbidden();
    await assertNotLastSuperAdmin(user.id);
  }
  if (user.role === "ADMIN" && actor.role !== "SUPERADMIN") throw forbidden();
  await prisma.user.delete({ where: { id: userId } });
  await audit(actor.id, "user.delete", "user", userId, `${user.email} ${user.role}`);
  return { deleted: true };
}

export async function changeOwnPassword(actor: Actor, body: unknown) {
  const input = parseBody(passwordChangeSchema, body);
  try {
    await auth.api.changePassword({
      body: {
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
        revokeOtherSessions: true,
      },
      headers: await headers(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not change the password";
    throw new AppError(400, "VALIDATION_ERROR", message);
  }
  return { changed: true };
}

function assignableRole(actor: Actor, role: Role) {
  if (!ROLES.includes(role)) return false;
  if (actor.role === "SUPERADMIN") return true;
  return role === "HANDLER" || role === "VIEWER";
}

async function assertNotLastSuperAdmin(userId: string) {
  const others = await prisma.user.count({ where: { role: "SUPERADMIN", active: true, NOT: { id: userId } } });
  if (others === 0) throw new AppError(400, "VALIDATION_ERROR", "At least one active super admin is required");
}

function serializeUser(user: { id: string; name: string; email: string; role: string; active: boolean; createdAt: Date }) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt.toISOString(),
  };
}
