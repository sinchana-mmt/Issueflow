# Roles & permissions

Source of truth: [`src/lib/permissions.ts`](../src/lib/permissions.ts) for the role/action matrix.

## The four roles

Defined in [`src/lib/constants.ts`](../src/lib/constants.ts):

```ts
export const ROLES = ["SUPERADMIN", "ADMIN", "HANDLER", "VIEWER"] as const;
```

| Role | Display label | In one sentence |
|---|---|---|
| `SUPERADMIN` | Super Admin | Everything, unconditionally — `can()` short-circuits `true` before checking any set. Only role that can read the audit log, change org settings, or grant the SUPERADMIN role itself. |
| `ADMIN` | Internal Admin | Day-to-day administration: manage companies/users, reports, import/archive issues, delete others' comments/attachments, export, manage share links. Cannot touch settings, audit log, or role changes. |
| `HANDLER` | Issue Handler | Read/write on issues only: create, edit any issue, change status/priority, **assign**, escalate, comment, upload. No companies, employees, reports, import, archive or export. |
| `VIEWER` | Internal Viewer | Read-only on issues and the dashboard. No other pages. |

## Everyone sees every issue

There is **no per-company restriction**: every active employee sees every company's issues, and the dashboard is the same for everyone. `hasFullCompanyAccess()` returns `true` for any active user, so `issueCompanyScopeWhere()`, `companyScopeWhere()` and `assertCompanyAccess()` in [`server/access.ts`](../src/server/access.ts) no longer narrow anything, and an `@mention` notifies anyone mentioned.

The `CompanyAccess` table and its `/api/v1/companies/:id/access` endpoints (SUPERADMIN only, via `company.access.manage`) still exist but no longer affect what anyone can see; the grant panels were removed from the company and employee pages.

### Admin-only areas

The sidebar hides Customer Companies (`company.manage`), Employees (`user.manage`) and Reports (`report.read`) from HANDLER and VIEWER, and the pages redirect to the dashboard. The matching APIs are gated too: `GET /api/v1/users`, `GET /api/v1/users/:id` (`user.manage`), `GET /api/v1/companies/:id` (`company.manage`) and `GET /api/v1/reports` (`report.read`). `GET /api/v1/people` (names for the assignee picker) and `GET /api/v1/companies` (names for the company picker) stay open to all employees. Administration (`/settings`) stays visible to everyone for their own profile and password.

## The full action matrix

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
| `report.read` | — | — | ✅ | ✅ | Reports page and `GET /api/v1/reports` (the dashboard is open to all) |
| `issue.create` | — | ✅ | ✅ | ✅ | `createIssue()` in `server/issues.ts` |
| `issue.import` | — | — | ✅ | ✅ | `importIssues()` in `server/import.ts` — Excel bulk import |
| `issue.update` | — | ✅ | ✅ | ✅ | Editing title/description/due date on any issue |
| `issue.escalate` | — | ✅ | ✅ | ✅ | `escalateIssue()` in `server/assignments.ts` |
| `issue.status` | — | ✅ | ✅ | ✅ | Changing status/priority on any issue |
| `comment.create` | — | ✅ | ✅ | ✅ | `addComment()` in `server/comments.ts` |
| `attachment.upload` | — | ✅ | ✅ | ✅ | `saveAttachment()` in `server/attachments.ts` |
| `company.manage` | — | — | ✅ | ✅ | Create/edit/archive/delete companies, and their branches |
| `company.access.manage` | — | — | — | ✅ | Legacy company grants (no longer restrict anything) |
| `user.manage` | — | — | ✅ | ✅ | Create/edit/delete employee accounts |
| `issue.assign` | — | ✅ | ✅ | ✅ | `assignIssue()` — assigning or reassigning |
| `issue.archive` | — | — | ✅ | ✅ | Archive/restore an issue, and the hard-delete action |
| `comment.delete` | — | — | ✅ | ✅ | Delete **anyone's** comment (your own comment can always be deleted by you regardless of role — see below) |
| `attachment.delete` | — | — | ✅ | ✅ | Delete **anyone's** attachment (same own-content exception) |
| `export` | — | — | ✅ | ✅ | CSV/JSON/XLSX exports, `/api/v1/exports/*` |
| `share.manage` | — | — | ✅ | ✅ | Create/revoke share links, manage recipients |
| `user.role` | — | — | — | ✅ | Grant the `ADMIN` role to someone (see constraints below) |
| `settings.update` | — | — | — | ✅ | Organization name + timezone |

| `audit.read` | — | — | — | ✅ | `/audit` page and `GET /api/v1/audit` |

Not an `Action`, but admin-only the same way: `GET /api/v1/system/storage` (free disk space) and the low-disk banner are shown to ADMIN and SUPERADMIN (`isAdmin()`).

## Issue edit and status rules

`canEditIssue(actor)` and `canChangeStatus(actor)` are just `can(actor, "issue.update")` and `can(actor, "issue.status")`: a HANDLER may edit and move **any** issue, not only ones they are assigned to or reported.

## Content-ownership exceptions (not in `can()` at all)

- **Comment delete** ([`server/comments.ts`](../src/server/comments.ts)): `comment.authorId === actor.id || can(actor, "comment.delete")` — you can always delete your own comment, any role, plus ADMIN/SUPERADMIN can delete anyone's.
- **Attachment delete** ([`server/attachments.ts`](../src/server/attachments.ts)): identical pattern — `uploadedById === actor.id || can(actor, "attachment.delete")`.

## Role-assignment rules (`updateUser()` in [`server/users.ts`](../src/server/users.ts))

- `assignableRole(actor, role)`: SUPERADMIN can assign any role; ADMIN can only assign `HANDLER` or `VIEWER` — **an ADMIN cannot create or promote to ADMIN or SUPERADMIN**, even though `user.manage` is in their capability set.
- Nobody — including SUPERADMIN — can demote or deactivate the **last active SUPERADMIN** (`assertNotLastSuperAdmin()`); the system always keeps at least one.
- A user cannot change their own role or deactivate themself, to prevent accidental self-lockout.
- Only SUPERADMIN can touch another SUPERADMIN's record at all.

## Customer share links — a wholly separate permission system

Share-link permissions (`READ` / `COMMENT` / `UPLOAD`) have **nothing to do with the roles above** — a customer holding a link has no `Actor`, no role, and never calls `can()`. The check is a simple rank comparison in [`server/share.ts`](../src/server/share.ts):

```ts
const rank = { READ: 1, COMMENT: 2, UPLOAD: 3 };
allow(permission, needed) => rank[permission] >= rank[needed]
```

So `UPLOAD` implies `COMMENT` implies `READ` — each tier is a strict superset, not three independent toggles.

**Named recipients, on top of the tier.** Independently of the READ/COMMENT/UPLOAD tier, a share link can optionally be restricted to one or more specific email addresses (`ShareLinkRecipient`, migration `20261204000000_access_control`). A link created with no recipients behaves exactly as before — open to anyone holding the URL. A link created *with* recipients requires a visitor to verify one of those emails (`POST /api/share/[token]/verify`) before any content, comment, or upload is reachable — see [`features.md#share-links`](features.md#share-links) for the full flow.

**Access code, on top of that.** A link can also require a one-time-shown access code (stored hashed). Visitors then need the code, and a listed email if the link has recipients.

**What a share link never shows**: internal comments, attachments not marked shareable, archived issues (404), and the staff-only import notes (contact person, solution, comments), which live in an internal comment rather than the description.
