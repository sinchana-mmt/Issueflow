# Roles & permissions

Source of truth: [`src/lib/permissions.ts`](../src/lib/permissions.ts) for the role/action matrix, and [`src/server/access.ts`](../src/server/access.ts) for the per-company access layer on top of it.

## The four roles

Defined in [`src/lib/constants.ts`](../src/lib/constants.ts):

```ts
export const ROLES = ["SUPERADMIN", "ADMIN", "HANDLER", "VIEWER"] as const;
```

| Role | Display label | In one sentence |
|---|---|---|
| `SUPERADMIN` | Super Admin | Everything, unconditionally — `can()` short-circuits `true` before checking any set. Only role that can read the audit log, change org settings, or grant the SUPERADMIN role itself. Always sees every company. |
| `ADMIN` | Internal Admin | Day-to-day administration: manage companies/users, assign/archive issues, delete others' comments/attachments, export, manage share links, grant company access. Cannot touch settings, audit log, or role changes. Always sees every company. |
| `HANDLER` | Issue Handler | The working role: create/edit issues, change status (on issues assigned to them), escalate, comment, upload. Cannot assign issues to others, archive, delete others' content, or export. **Sees only companies an admin has granted them.** |
| `VIEWER` | Internal Viewer | Read-only. The only flat permission is `report.read`. **Sees only companies an admin has granted them.** |

## Per-company access (`CompanyAccess`)

Roles are flat and global, but **which companies a HANDLER or VIEWER can see is not** — that is a separate, per-employee grant layer on top of the role table, enforced in [`src/server/access.ts`](../src/server/access.ts) and granted on each company's page by an ADMIN or SUPERADMIN.

```ts
// lib/permissions.ts
export function hasFullCompanyAccess(actor: Actor) {
  return actor.role === "SUPERADMIN" || actor.role === "ADMIN";
}
```

- **SUPERADMIN and ADMIN always see every company.** They are the ones who manage the grants, so restricting them could lock an admin out of a company they need to administer.
- **HANDLER and VIEWER see only companies with an explicit `CompanyAccess` row** for their user id (migration `20261204000000_access_control`). No row, no access — default-deny, not default-allow.
- A restricted user hitting a company or issue they can't see gets a plain **404**, never 403 — the existence of a company they have no access to is not revealed to them.
- This is enforced at the data layer (`issueCompanyScopeWhere()`, `companyScopeWhere()`, `assertCompanyAccess()` in `server/access.ts`), not just hidden in the UI — a restricted employee calling `GET /api/v1/companies/:id` directly for a company they lack access to gets the same 404 as the page would.

**Upgrading an existing deployment**: the migration backfills — every active HANDLER/VIEWER keeps access to every company that already existed at migration time. Nothing already running is silently locked out; access only becomes default-deny for *new* companies and *new* employees created after the migration. See [`data-model.md`](data-model.md#migration-history).

### The issue-participant bypass

One deliberate exception: being the **assignee, reporter, or escalation target** of a specific issue grants that one issue even without a `CompanyAccess` row for its company.

```ts
// server/access.ts
export function isIssueParticipant(actor, issue) {
  return issue.assigneeId === actor.id || issue.reporterId === actor.id || issue.escalatedToId === actor.id;
}
```

Why: an admin assigning someone to an issue in a company they haven't been granted would otherwise hand them a ticket they can never open — a broken, confusing state. The same rule is part of `issueCompanyScopeWhere()`, so the issue also appears in their issue list, "My issues", dashboard counts and lists, reports and exports. The bypass is narrow: it covers **only the issues they take part in**, never another issue of that company, and not the company page itself. Granting the company is still a separate, explicit step.

The same rule protects attachments and mentions: downloading `GET /api/v1/attachments/:id` needs participation or company access (else 404), and an `@mention` notifies someone only if they are ADMIN/SUPERADMIN, a participant, or hold `CompanyAccess` for the issue's company.

### Managing grants

On each company's page (`/companies/:id`), visible to anyone with `company.access.manage`:
- A list of every active HANDLER/VIEWER employee with a checkbox — checking it grants access, unchecking revokes it. `POST /api/v1/companies/:id/access` / `DELETE /api/v1/companies/:id/access/:userId`.
- Each grant/revoke writes an `AdminAudit` row (`company.access.grant` / `company.access.revoke`).
- The reverse view — which companies one employee can see — is shown read-only on that employee's own page.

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
| `report.read` | ✅ | ✅ | ✅ | ✅ | Dashboard, Reports page |
| `issue.create` | — | ✅ | ✅ | ✅ | `createIssue()` in `server/issues.ts` — also requires company access |
| `issue.import` | — | — | ✅ | ✅ | `importIssues()` in `server/import.ts` — Excel bulk import, also requires company access |
| `issue.update` | — | ✅ | ✅ | ✅ | Editing title/description/due date — gated again at the record level, see below |
| `issue.escalate` | — | ✅ | ✅ | ✅ | `escalateIssue()` in `server/assignments.ts` |
| `issue.status` | — | ✅ | ✅ | ✅ | Changing status/priority — gated again at the record level, see below |
| `comment.create` | — | ✅ | ✅ | ✅ | `addComment()` in `server/comments.ts` |
| `attachment.upload` | — | ✅ | ✅ | ✅ | `saveAttachment()` in `server/attachments.ts` |
| `company.manage` | — | — | ✅ | ✅ | Create/edit/archive/delete companies, and their branches |
| `company.access.manage` | — | — | ✅ | ✅ | Grant/revoke a HANDLER's or VIEWER's access to a company |
| `user.manage` | — | — | ✅ | ✅ | Create/edit/delete employee accounts |
| `issue.assign` | — | — | ✅ | ✅ | `assignIssue()` — reassigning to someone else |
| `issue.archive` | — | — | ✅ | ✅ | Archive/restore an issue, and the hard-delete action |
| `comment.delete` | — | — | ✅ | ✅ | Delete **anyone's** comment (your own comment can always be deleted by you regardless of role — see below) |
| `attachment.delete` | — | — | ✅ | ✅ | Delete **anyone's** attachment (same own-content exception) |
| `export` | — | — | ✅ | ✅ | CSV/JSON/XLSX exports, `/api/v1/exports/*` |
| `share.manage` | — | — | ✅ | ✅ | Create/revoke share links, manage recipients |
| `user.role` | — | — | — | ✅ | Grant the `ADMIN` role to someone (see constraints below) |
| `settings.update` | — | — | — | ✅ | Organization name + timezone |

Not an `Action`, but admin-only the same way: `GET /api/v1/system/storage` (free disk space) and the low-disk banner are shown to ADMIN and SUPERADMIN (`hasFullCompanyAccess()`).
| `audit.read` | — | — | — | ✅ | `/audit` page and `GET /api/v1/audit` |

## Record-level rules (a second check on top of the table above)

### `canEditIssue(actor, issue)`
```ts
if (!can(actor, "issue.update")) return false;
if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
return issue.assigneeId === actor.id || issue.reporterId === actor.id;
```
A HANDLER can edit (title/description/due date/branch/reported date) only an issue they are **assigned to or reported**, not any issue in the system, even though `issue.update` is in their flat capability set — and, per the access layer above, only if they can see the issue's company at all (or are a participant on it).

### `canChangeStatus(actor, issue)`
```ts
if (!can(actor, "issue.status")) return false;
if (actor.role === "SUPERADMIN" || actor.role === "ADMIN") return true;
return issue.assigneeId === actor.id;
```
Same idea for status/priority changes, but narrower: **only the current assignee** (not the reporter) may change status as a HANDLER.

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
