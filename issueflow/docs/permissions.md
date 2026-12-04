# Roles & permissions

Source of truth: [`src/lib/permissions.ts`](../src/lib/permissions.ts). Roles are flat and global — there is **no per-company or per-project membership**. A HANDLER who can see issues can see every customer company's issues; the company filter in the UI is a view convenience (`companyContext()` + a cookie), not an access boundary. If you need per-customer staff restriction, it does not exist today — see `known-issues.md`.

## The four roles

Defined in [`src/lib/constants.ts`](../src/lib/constants.ts):

```ts
export const ROLES = ["SUPERADMIN", "ADMIN", "HANDLER", "VIEWER"] as const;
```

| Role | Display label | In one sentence |
|---|---|---|
| `SUPERADMIN` | Super Admin | Everything, unconditionally — `can()` short-circuits `true` before checking any set. Only role that can read the audit log, change org settings, or grant the SUPERADMIN role itself. |
| `ADMIN` | Internal Admin | Day-to-day administration: manage companies/users, assign/archive issues, delete others' comments/attachments, export, manage share links. Cannot touch settings, audit log, or role changes. |
| `HANDLER` | Issue Handler | The working role: create/edit issues, change status (on issues assigned to them), escalate, comment, upload. Cannot assign issues to others, archive, delete others' content, or export. |
| `VIEWER` | Internal Viewer | Read-only. The only permission is `report.read`. |

## The full matrix

18 actions (the `Action` union type in `permissions.ts`), computed by `can(actor, action)`:

```ts
if (!actor.active) return false;
if (actor.role === "SUPERADMIN") return true;
if (actor.role === "ADMIN")   return admin.has(action);
if (actor.role === "HANDLER") return handler.has(action);
return viewer.has(action);
```

`actor.active === false` denies **everything**, for every role — a deactivated SUPERADMIN included, since that check runs before the role short-circuit.

| Action | VIEWER | HANDLER | ADMIN | SUPERADMIN | Used where |
|---|:---:|:---:|:---:|:---:|---|
| `report.read` | ✅ | ✅ | ✅ | ✅ | Dashboard, Reports page |
| `issue.create` | — | ✅ | ✅ | ✅ | `createIssue()` in `server/issues.ts` |
| `issue.update` | — | ✅ | ✅ | ✅ | Editing title/description/due date — gated again at the record level, see below |
| `issue.escalate` | — | ✅ | ✅ | ✅ | `escalateIssue()` in `server/assignments.ts` |
| `issue.status` | — | ✅ | ✅ | ✅ | Changing status/priority — gated again at the record level, see below |
| `comment.create` | — | ✅ | ✅ | ✅ | `addComment()` in `server/comments.ts` |
| `attachment.upload` | — | ✅ | ✅ | ✅ | `saveAttachment()` in `server/attachments.ts` |
| `company.manage` | — | — | ✅ | ✅ | Create/edit/archive/delete companies |
| `user.manage` | — | — | ✅ | ✅ | Create/edit/delete employee accounts |
| `issue.assign` | — | — | ✅ | ✅ | `assignIssue()` — reassigning to someone else |
| `issue.archive` | — | — | ✅ | ✅ | Archive/restore an issue, and the hard-delete action |
| `comment.delete` | — | — | ✅ | ✅ | Delete **anyone's** comment (your own comment can always be deleted by you regardless of role — see below) |
| `attachment.delete` | — | — | ✅ | ✅ | Delete **anyone's** attachment (same own-content exception) |
| `export` | — | — | ✅ | ✅ | CSV/JSON/XLSX exports, `/api/v1/exports/*` |
| `share.manage` | — | — | ✅ | ✅ | Create/revoke share links |
| `user.role` | — | — | — | ✅ | Grant the `ADMIN` role to someone (see constraints below) |
| `settings.update` | — | — | — | ✅ | Organization name + timezone |
| `audit.read` | — | — | — | ✅ | `/audit` page and `GET /api/v1/audit` |

## Record-level rules (a second check on top of the table above)

Two functions add per-record logic that the flat table above can't express:

### `canEditIssue(actor, issue)`
```ts
if (!can(actor, "issue.update")) return false;
if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
return issue.assigneeId === actor.id || issue.reporterId === actor.id;
```
A HANDLER can edit (title/description/due date) only an issue they are **assigned to or reported**, not any issue in the system, even though `issue.update` is in their flat capability set.

### `canChangeStatus(actor, issue)`
```ts
if (!can(actor, "issue.status")) return false;
if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
return issue.assigneeId === actor.id;
```
Same idea for status/priority changes, but narrower: **only the current assignee** (not the reporter) may change status as a HANDLER.

## Content-ownership exceptions (not in `can()` at all)

Checked directly at the call site, not through the permission table:

- **Comment delete** ([`server/comments.ts`](../src/server/comments.ts)): `comment.authorId === actor.id || can(actor, "comment.delete")` — you can always delete your own comment, any role, plus ADMIN/SUPERADMIN can delete anyone's.
- **Attachment delete** ([`server/attachments.ts`](../src/server/attachments.ts)): identical pattern — `uploadedById === actor.id || can(actor, "attachment.delete")`.

## Role-assignment rules (`updateUser()` in [`server/users.ts`](../src/server/users.ts))

Promoting/demoting users has its own constraints, separate from the action table:

- `assignableRole(actor, role)`: SUPERADMIN can assign any role; ADMIN can only assign `HANDLER` or `VIEWER` — **an ADMIN cannot create or promote to ADMIN or SUPERADMIN**, even though `user.manage` is in their capability set.
- Nobody — including SUPERADMIN — can demote or deactivate the **last active SUPERADMIN** (`assertNotLastSuperAdmin()`); the system always keeps at least one.
- A user cannot change their own role or deactivate themself (`self && (input.role || input.active === false)` is rejected), to prevent accidental self-lockout.
- Only SUPERADMIN can touch another SUPERADMIN's record at all (`(user.role === "SUPERADMIN" ...) && actor.role !== "SUPERADMIN"` → forbidden).

## Customer share links — a wholly separate permission system

Share-link permissions (`READ` / `COMMENT` / `UPLOAD`) have **nothing to do with the roles above** — a customer holding a link has no `Actor`, no role, and never calls `can()`. The check is a simple rank comparison in [`server/share.ts`](../src/server/share.ts):

```ts
const rank = { READ: 1, COMMENT: 2, UPLOAD: 3 };
allow(permission, needed) => rank[permission] >= rank[needed]
```

So `UPLOAD` implies `COMMENT` implies `READ` — each tier is a strict superset, not three independent toggles. See [`features.md#share-links`](features.md#share-links) for how a link is created and what each tier actually allows.
