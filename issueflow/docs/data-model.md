# Data model

Source of truth: [`prisma/schema.prisma`](../prisma/schema.prisma). 18 models, 4 enums, applied through 6 migrations under `prisma/migrations/`. Every model here is listed with its purpose, key fields, relations, and which feature(s) in [`features.md`](features.md) own it.

## Entity relationship, in words

```
User ──reports──┐
     ──assigned──┼──> Issue ──belongs to──> Company
     ──escalated─┘        │
                           ├──> Comment (staff or customer, internal/shared flag)
                           ├──> Attachment (files)
                           ├──> ActivityLog (full audit trail of field changes)
                           ├──> Assignment (who assigned it to whom, when)
                           └──> Escalation (who escalated it to whom, why)

Company ──> ShareLink ──> ShareLinkRecipient (optional: restricts the link to named emails)
Company <──> User, through CompanyAccess (per-employee grant: which Handlers/Viewers see this company)
User ──> Notification (in-app alerts)
User ──> SavedFilter (saved issue-list queries — feature exists, no UI reaches it, see known-issues.md)
(anyone) ──> AdminAudit (administrative actions: user/company/settings changes, exports, access grants)
AppSetting (single row, id="app": org name + timezone)
```

## Auth models (better-auth's schema, not hand-written)

These four exist because better-auth's Prisma adapter requires them. **Don't edit them to "clean up" — better-auth reads/writes this exact shape.**

- **`User`** — also carries the app's own fields bolted on via `additionalFields` in [`lib/auth.ts`](../src/lib/auth.ts): `role` (`SUPERADMIN`/`ADMIN`/`HANDLER`/`VIEWER`, see [`permissions.md`](permissions.md)) and `active` (soft-disable; `databaseHooks.session.create.before` in `auth.ts` refuses to create a session for an inactive user). Every reporter/assignee/escalation/comment-author/audit-actor field elsewhere points here.
- **`Session`** — one row per logged-in session, token + expiry. Cascade-deletes with the user.
- **`Account`** — holds the hashed password (`providerId: "credential"`). One `User` can only have one `Account` here since there's no OAuth.
- **`Verification`** — better-auth's generic token-storage table (password reset, etc.). Present for completeness; the app never triggers email verification since `emailAndPassword.disableSignUp` is `true` and admins create accounts pre-verified.

## `AppSetting`

Single row, fixed id `"app"`. Two fields: `organizationName`, `timezone`. The timezone drives due-date classification in reminders (see `lib/reminders.ts`). Read/write: [`server/settings.ts`](../src/server/settings.ts).

## `Company`

A **customer** (not a staff workspace — see `permissions.md` for why staff have no per-company membership). Fields: `compId` (your own external reference code, unique), `name`, `key` (short code used in issue keys, e.g. `ACME`, unique, **locked once an issue exists** — enforced in [`server/companies.ts`](../src/server/companies.ts)), `nextIssueNumber` (the counter behind issue keys), `archivedAt` (soft-delete for the company record itself — separate from hard-deleting issues).

Owns: `issues`, `shareLinks`, `access` (see [`CompanyAccess`](#companyaccess) below).

## `Issue`

The central model. Fields of note:
- `number` + `company.key` → formatted as `ACME-0001` by [`lib/keys.ts`](../src/lib/keys.ts)'s `formatIssueKey()`. `number` is allocated inside the create transaction via `company.update({ nextIssueNumber: { increment: 1 } })`, so it's race-safe and never reused — even after delete.
- `status` (`OPEN`/`PENDING`/`IN_PROGRESS`/`CLOSED`) — transitions are constrained by [`lib/workflow.ts`](../src/lib/workflow.ts), not free-form.
- `priority` (`P1`–`P4`).
- `assigneeId` / `reporterId` / `escalatedToId` — all nullable `User` references with `onDelete: SetNull`, so deleting a user never breaks an issue; `reporterName` is a frozen string snapshot taken at creation time so the reporter's name still displays even if that user is later deleted.
- `dueDate` (`@db.Date` — no time component) drives reminders.
- `closedAt` — set/cleared automatically whenever status flips to/from `CLOSED` (see `server/issues.ts`).
- `archivedAt` — soft-delete for *editing* (an archived issue can be restored); true hard-delete is a separate operation, see below.

Owns: `comments`, `attachments`, `activities`, `notifications`, `assignments`, `escalations`.

**Hard delete.** `deleteIssue()` in `server/issues.ts` is a genuine, irreversible delete (migration `20261127140000_hard_delete` — the name says it plainly). It deletes comments, activity, assignments, escalations, and attachment rows (plus the files on disk) inside one transaction, then deletes the issue itself, then writes one `AdminAudit` row. **Not atomic across sibling issues**: `deleteCompany()` loops this per-issue, so a failure partway through a company delete leaves some issues gone and some not. See `known-issues.md`.

## `Comment`

- `authorId` (nullable `User`) + `authorName` (frozen snapshot) for staff comments; `shareLinkId` (nullable `ShareLink`) for customer comments instead.
- **`internal`** (boolean, default `true`) — the field the staff-reply-visibility feature hinges on. `true` = staff-only; `false` = visible on the company's share links. Customer-submitted comments are always created with `internal: false`. See [`features.md#comments`](features.md#comments--visibility).

## `ActivityLog`

Append-only, per-issue history of every tracked field change (`action` + `field` + `oldValue` + `newValue`), e.g. `STATUS_CHANGED`, `PRIORITY_CHANGED`, `ASSIGNEE_CHANGED`. Labels for display live in `ACTIVITY_LABEL` in [`lib/constants.ts`](../src/lib/constants.ts). This is the per-issue audit trail — distinct from `AdminAudit` below, which is administrative (company/user/settings), not per-issue.

## `Attachment`

`fileName` (original, sanitized for display) vs. `storedName` (a random UUID + extension — the name on disk, so the two are deliberately decoupled: path traversal and filename collisions are both structurally impossible). `uploadedById` nullable (`onDelete: SetNull`) + `uploadedByName` frozen snapshot, same pattern as everywhere else. `shareLinkId` set when a customer uploaded it.

## `Assignment` / `Escalation`

Both are append-only history tables, one row per change, each capturing `actorId`+`actorName` (who did it), `fromUserId`→`toUserId` (what changed), and (for `Escalation`) `reason` + `toName` (frozen snapshot of the target's name). The live state (`issue.assigneeId`, `issue.escalatedToId`) is on `Issue`; these tables are purely the "how did we get here" history shown in the issue detail page's sidebar.

## `Notification`

In-app only — no email/SMS anywhere in the codebase. `type` is one of the 11 `NotificationType` enum values (`ASSIGNED`, `REASSIGNED`, `ESCALATED`, `COMMENT`, `MENTION`, `PRIORITY_CHANGED`, `STATUS_CHANGED`, `CLOSED`, `REOPENED`, `DUE_TOMORROW`, `DUE_TODAY`, `OVERDUE`). `dedupKey` (nullable, unique) lets reminder-sending use `upsert` so a repeated cron tick can never double-notify for the same (user, issue, kind, date) — see `lib/reminders.ts`'s `reminderDedupKey()`.

## `SavedFilter`

Per-user saved issue-list query strings. The model, migration, and three API endpoints (`GET/POST/DELETE /api/v1/filters`) all exist and work — but [`app/(app)/filters/page.tsx`](../src/app/(app)/filters/page.tsx) is a redirect stub, so there's no UI that reaches them. Dead feature; see `known-issues.md`.

## `AdminAudit`

Administrative-action audit log — company create/update/archive/delete, user create/update/delete, settings changes, exports, share-link create/revoke. Written by `audit()` in [`server/access.ts`](../src/server/access.ts). Viewable at `/audit`, gated by the `audit.read` permission (SUPERADMIN only — see `permissions.md`).

## `ShareLink`

The customer-access mechanism. `tokenHash` is a SHA-256 hash (`lib/share-token.ts`) — **the raw token is never stored**, only shown once at creation time, so a database leak alone can't produce working links. `permission` is one of `READ` / `COMMENT` / `UPLOAD` (each a strict superset of the one before — see `features.md`). `expiresAt` (optional) and `revokedAt` (set by an explicit revoke action) both independently invalidate the link; `resolveShareLink()` in `server/share.ts` checks both on every request.

Owns `recipients` — see `ShareLinkRecipient` below.

## `CompanyAccess`

The per-employee company grant behind the access-control feature in [`permissions.md`](permissions.md#per-company-access-companyaccess). One row = one (user, company) pair that is allowed. `@@unique([userId, companyId])` so a grant can only exist once; `grantedById` (nullable, `onDelete: SetNull`) records who granted it, for the audit trail. Only ever consulted for HANDLER/VIEWER — ADMIN/SUPERADMIN bypass this table entirely (`hasFullCompanyAccess()`). Granted/revoked from each company's page; read/write in [`server/company-access.ts`](../src/server/company-access.ts).

## `ShareLinkRecipient`

Optional per-link allow-list of email addresses. `@@unique([shareLinkId, email])`. **Empty = the share link's original, unrestricted behavior** (anyone holding the URL can open it) — a row only gets added when an admin explicitly types a recipient email when creating the link, or adds one afterward from the company page. Non-empty = `assertShareAccess()` in `server/share.ts` requires a visitor to verify one of these emails (`POST /api/share/[token]/verify`, see [`lib/share-recipient.ts`](../src/lib/share-recipient.ts) for how verification is signed into a cookie) before any share route — the issue list, one issue, comments, or attachment downloads — returns anything.

## Enums

| Enum | Values |
|---|---|
| `IssueStatus` | `OPEN`, `PENDING`, `IN_PROGRESS`, `CLOSED` |
| `Priority` | `P1`, `P2`, `P3`, `P4` |
| `SharePermission` | `READ`, `COMMENT`, `UPLOAD` |
| `NotificationType` | `ASSIGNED`, `REASSIGNED`, `ESCALATED`, `COMMENT`, `MENTION`, `PRIORITY_CHANGED`, `STATUS_CHANGED`, `CLOSED`, `REOPENED`, `DUE_TOMORROW`, `DUE_TODAY`, `OVERDUE` |

## Migration history

| Migration | What it added |
|---|---|
| `20261123000000_init` | the original schema |
| `20261124100000_companies` | the `Company` model (customer-company concept) |
| `20261127000000_product_model` | issue/product-related schema changes |
| `20261127120000_comment_visibility` | the `Comment.internal` column — see `features.md#comments` |
| `20261127140000_hard_delete` | switched issue deletion from soft to hard delete |
| `20261204000000_access_control` | `CompanyAccess` and `ShareLinkRecipient`; also **backfills** every active HANDLER/VIEWER's access to every company that existed at migration time, so an existing deployment isn't silently locked out — see [`permissions.md`](permissions.md#per-company-access-companyaccess) |
