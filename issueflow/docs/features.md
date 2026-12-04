# Features

Every feature, what it does, where it lives, and anything non-obvious about how it behaves.

## Issues

**Create** — [`server/issues.ts`](../src/server/issues.ts) `createIssue()`. Requires `issue.create`. The issue number is allocated inside the same transaction as the insert (`company.update({ nextIssueNumber: { increment: 1 } } )`), so two simultaneous creates against the same company can never collide, and a deleted issue's number is never reused. If an assignee is set at creation, that also requires `issue.assign` and writes an `Assignment` row plus an `ASSIGNED` notification.

**Edit** — `updateIssue()` in the same file. Title/description/due-date changes require `canEditIssue()` (assignee, reporter, or ADMIN+); status/priority changes require `canChangeStatus()` (assignee or ADMIN+ — see [`permissions.md`](permissions.md)). Status changes are constrained by a fixed state machine, [`lib/workflow.ts`](../src/lib/workflow.ts):

```
OPEN         → PENDING, IN_PROGRESS, CLOSED
PENDING      → OPEN, IN_PROGRESS, CLOSED
IN_PROGRESS  → OPEN, PENDING, CLOSED
CLOSED       → OPEN, PENDING, IN_PROGRESS
```
(Every status can reach every other — it's a full graph, not a one-way pipeline — but the check still exists so an invalid string can't be sent as a status.) Closing an issue stamps `closedAt`; reopening clears it. Every field change writes one `ActivityLog` row and, for status/priority, a notification to the issue's participants.

**Optimistic concurrency** — a PATCH can include the `updatedAt` it last saw; if the row's current `updatedAt` doesn't match, the request is rejected with a 409 `CONFLICT` ("This issue was updated by someone else. Refresh and try again.") instead of silently overwriting a concurrent edit.

**Archive vs. delete** — two distinct, separate operations:
- *Archive* (`archived: true` in a PATCH) is reversible — `archivedAt` is set, the issue stops accepting edits/comments/attachments until restored, requires `issue.archive`.
- *Delete* (`DELETE /api/v1/issues/:id`) is a genuine, irreversible hard delete — also requires `issue.archive` (there's no separate "hard delete" permission). Removes comments, activity, assignments, escalations, attachment rows, and the files themselves from disk, in one transaction, then writes an `AdminAudit` row. The UI confirms with an explicit warning before calling it.

**List & search** — [`lib/issue-query.ts`](../src/lib/issue-query.ts) parses the URL query string into a typed filter object and builds the Prisma `where`/`orderBy`. The free-text search (`q`) matches title, description, company name/key/compId, reporter name, and assignee name — and separately recognizes an exact issue key (`ACME-0001`) via [`lib/keys.ts`](../src/lib/keys.ts)'s `parseIssueKey()` and matches that precisely. Filterable by company, status, priority, assignee (including "unassigned"), reporter, escalation target, created/closed date ranges, and archived state (`active`/`archived`/`all`). Pagination is page+pageSize (max 100/page).

## Assignment & escalation

**Assignment** — `assignIssue()` in [`server/assignments.ts`](../src/server/assignments.ts), requires `issue.assign` (ADMIN+ only — a HANDLER cannot reassign, even their own issue). Writes one `Assignment` history row per change and notifies both the previous and new assignee (minus the actor, who doesn't need to be told about their own action).

**Escalation** — `escalateIssue()`, same file, requires `issue.escalate` (HANDLER+). Distinct from assignment: an issue can be escalated to someone *without* reassigning it — `escalatedToId` is a separate field from `assigneeId`. Requires a free-text `reason`. One `Escalation` history row per change, target must be a different person than the current escalation target (can't "escalate" to the same person twice in a row), and the target is notified.

## Comments & visibility

[`server/comments.ts`](../src/server/comments.ts) (staff) and `shareComment()` in [`server/share.ts`](../src/server/share.ts) (customer) both write to the same `Comment` table, distinguished by the `internal` boolean:

| Who writes it | `internal` | `shareLinkId` | Visible to customer? |
|---|:---:|:---:|:---:|
| Staff, default | `true` | `null` | No — staff-only |
| Staff, opted in | `false` | `null` | **Yes** — shown on that company's share link, labelled "Support team" |
| Customer (via share link) | always `false` | set | Yes (it's their own message) |

The staff comment form has a **"Share this reply with the customer"** checkbox (unchecked by default — new comments stay internal unless a staff member explicitly opts in). This is what makes two-way communication through a share link actually work: without checking it, a customer's question sits in the system with no visible reply, even if staff have answered it internally. Each comment in the staff view carries a badge: **Staff only** / **Shared with customer** / **From customer**.

`@name` mentions (regex in [`server/notifications.ts`](../src/server/notifications.ts)'s `mentionedNames()`) notify any active user whose name matches, in addition to the normal participant notifications.

Deleting a comment: your own, any role — or `comment.delete` (ADMIN+) for anyone's.

## Attachments

`saveAttachment()` ([`server/attachments.ts`](../src/server/attachments.ts)) for staff, `shareUpload()` ([`server/share.ts`](../src/server/share.ts)) for customers (requires the `UPLOAD` tier on the share link). Validation in [`lib/files.ts`](../src/lib/files.ts) is three layers deep for every file:
1. Extension must be in an allow-list (png, jpg/jpeg, webp, pdf, txt, csv, docx, xlsx, zip) **and**
2. the declared MIME type must match that extension **and**
3. the actual file bytes must start with the correct magic number (checked for png/jpeg/pdf/zip-family) — so a `.png` that is actually an executable with a renamed extension is rejected.

Max size: 20 MB (`MAX_ATTACHMENT_BYTES` in [`lib/constants.ts`](../src/lib/constants.ts)). Stored on disk as `{uuid}.{ext}` under `ATTACHMENT_DIR`, decoupled from the original filename, which only exists in the database — this makes path traversal and filename collisions both structurally impossible (`storedPath()` in `attachments.ts` also independently re-validates the resolved path stays inside the attachment root). Delete: uploader (any role) or `attachment.delete` (ADMIN+).

## Share links

A share link is the **only** way a customer ever interacts with the system — there is no customer account, login, or password anywhere in this flow.

**Creating one** (`createShareLink()`, requires `share.manage`, ADMIN+): generates 32 random bytes ([`lib/share-token.ts`](../src/lib/share-token.ts)), shows the raw token to the admin **exactly once** at creation time, and stores only its SHA-256 hash. A database compromise alone cannot produce a working link from the stored data. Scoped to exactly one company, with a permission tier, an optional expiry, and optional named recipients (below).

**Three tiers**, each a strict superset of the one before (see [`permissions.md`](permissions.md) for the rank logic):
- `READ` — browse that company's issues and their public (non-internal) comments/attachments, nothing else.
- `COMMENT` — also post comments (always customer-visible, `internal: false`), rate-limited to 30 per 10 minutes per token.
- `UPLOAD` — also attach files, rate-limited to 20 per 10 minutes per token.

**Revoking** sets `revokedAt`; combined with an optional `expiresAt`, `resolveShareLink()` checks both on every single request — a revoked or expired token is rejected immediately, no caching of "is this link still good."

**Restricting to named people**, i.e. "only a few people outside the company" rather than anyone holding the URL. On the company page's share-link form, an admin can list one or more email addresses (`ShareLinkRecipient`). A link created with **no** recipients behaves exactly as before — open to anyone holding the URL, fully backward compatible with existing links. A link created **with** recipients is gated:

1. Every visitor-facing share route goes through `assertShareAccess(token)` in [`server/share.ts`](../src/server/share.ts) instead of the bare `resolveShareLink()` — the issue list, a single issue, posting a comment, uploading a file, and downloading an attachment all go through it.
2. If the link has recipients and the visitor hasn't verified one yet, the page renders [`components/recipient-gate.tsx`](../src/components/recipient-gate.tsx) — an email field — instead of any content.
3. Submitting it calls `POST /api/share/[token]/verify`. A match sets an HttpOnly cookie: the token's hash and the verified email, HMAC-signed with `BETTER_AUTH_SECRET` ([`lib/share-recipient.ts`](../src/lib/share-recipient.ts)) so it can't be forged and can be checked without a server-side session table. A mismatch returns a generic rejection — it doesn't confirm or deny that the link is gated at all, and the attempt is rate-limited (10 per 10 minutes per token, the same budget as comments/uploads).
4. The cookie is scoped to the whole site (`path: "/"`), not just `/share/[token]`, because it must reach both the page (`/share/[token]/...`) and the API routes (`/api/share/[token]/...`), which don't share a path prefix. This is safe because the cookie's *name* embeds the link's token hash — it cannot be replayed against a different link.
5. Admins can add or remove recipients on an existing link from the company page at any time ([`components/manage.tsx`](../src/components/manage.tsx)'s `ShareRecipients`); each change is audited (`share.recipient.add` / `share.recipient.remove`).

Pages: [`app/share/[token]/page.tsx`](../src/app/share/%5Btoken%5D/page.tsx) (the company's issue list) and [`app/share/[token]/issues/[issueId]/page.tsx`](../src/app/share/%5Btoken%5D/issues/%5BissueId%5D/page.tsx) (one issue, with the comment/upload form from [`components/share-panel.tsx`](../src/components/share-panel.tsx)).

## Per-company employee access

Full detail in [`permissions.md`](permissions.md#per-company-access-companyaccess) — summarized here because it touches nearly every list/detail endpoint. A HANDLER or VIEWER sees only companies an ADMIN/SUPERADMIN has explicitly granted them (`CompanyAccess`, default-deny); ADMIN/SUPERADMIN always see every company. Enforced at the data layer — the dashboard, the issues list, exports, reports, and direct `GET` of a specific company or issue all apply the same scope, so a restricted employee hitting an inaccessible record directly by ID gets a 404, not just a hidden menu item. One override: being the assignee, reporter, or escalation target of a specific issue opens that one issue even without a grant for its company (`isIssueParticipant()`), so an assignment never hands someone a ticket they can't open.

Managed from each company's page (`CompanyAccessPanel` in [`components/manage.tsx`](../src/components/manage.tsx)): a checkbox per active Handler/Viewer, `POST`/`DELETE /api/v1/companies/:id/access`. An employee's own page shows which companies they've been granted, read-only.

## Notifications

In-app only — [`server/notifications.ts`](../src/server/notifications.ts) + `notifyParticipants()` in [`server/participants.ts`](../src/server/participants.ts), which fans one event out to the issue's assignee, reporter, and escalation target (minus whoever triggered it). Read/unread state per user, a bell icon with an unread count in the header ([`components/shell.tsx`](../src/components/shell.tsx)), and a dedicated `/notifications` page. 11 notification types — see the enum table in [`data-model.md`](data-model.md).

## Due-date reminders

`runDueReminders()` in [`server/reminders.ts`](../src/server/reminders.ts), triggered by the worker on `REMINDER_CRON` (default every 15 minutes). For every open issue with a due date, classifies it as `overdue` / `today` / `tomorrow` / `later` **in the organization's configured timezone** ([`lib/reminders.ts`](../src/lib/reminders.ts)'s `classifyDue()`, using `Intl.DateTimeFormat` against the `Settings` timezone, not the server's local time or UTC). Notifies the assignee and reporter. A deterministic dedup key (`userId:issueId:kind:date`) means a repeated or overlapping cron run can never send the same reminder twice — it's an idempotent `upsert`, not a fire-and-hope send. **Reminders are purely informational**: they never change status, assignee, or priority.

## Reports & dashboard

`getDashboard()` in [`server/dashboard.ts`](../src/server/dashboard.ts) computes, in one batch of parallel queries: total/open/pending/in-progress/closed counts, a status breakdown (rendered as the pie chart — [`components/status-pie.tsx`](../src/components/status-pie.tsx)), a priority breakdown, per-company issue counts, the 8 most recently updated issues, the 8 most recent activity-log entries, per-employee open-issue workload, and three focused lists: assigned-to-me, unassigned, escalated. Everything respects the selected company filter (`companyContext()` — a cookie, see below) when one is set.

`reportSummary()` in [`server/reports.ts`](../src/server/reports.ts) adds a 12-month opened-vs-closed trend on top of the same dashboard data, shown on `/reports`.

## Company selection (the header dropdown)

[`src/lib/company.ts`](../src/lib/company.ts) defines one cookie name (`issueflow_company`); `POST /api/company` sets it, `companyContext(actor)` in [`server/companies.ts`](../src/server/companies.ts) reads it back on every page load to scope the dashboard and default the issue-list filter, from the set of companies that actor can see (see [Per-company employee access](#per-company-employee-access) above). **The cookie itself is only a view convenience, not a security boundary** — it just remembers which already-visible company is selected; it has no power to show a HANDLER or VIEWER a company they have not been granted.

## Excel import

ADMIN+ (`issue.import`) can bulk-add issues from an `.xlsx` file: the **Import issues from Excel** panel at the top of `/issues` (component [`components/import-issues.tsx`](../src/components/import-issues.tsx)), backed by `POST /api/v1/issues/import` (multipart: `file`, `companyId`, `dryRun`). Parsing lives in [`lib/issue-import.ts`](../src/lib/issue-import.ts), the write in [`server/import.ts`](../src/server/import.ts).

- The panel links a downloadable template (`GET /api/v1/issues/import-template.xlsx`): an `Issues` sheet with the tracker headers and Status/Priority dropdowns, plus an `Instructions` sheet. The template ships without an example row so nothing is imported by accident.
- Everything lands in the one company chosen in the form. The first sheet with a header row (searched in the first 10 rows) and at least one data row is used. Headers are matched case-insensitively: Issue/Title (required), Status, Priority, Description, Solution, Comments, Frequency, Person contacted, Customer, Date and Time, Sl no.
- Mapping: the issue text is the title; person contacted, solution, comments, frequency and the original customer/date text go into the description as Markdown. A bracketed code containing a digit in Customer, such as `Kaynes(K-01)`, becomes a `[K-01]` title prefix. Status `completed`/`compete`/`done` becomes Closed, `in progress` In Progress, unknown values Open with a warning; priority defaults to P3. The importing user is recorded as reporter; a parseable date becomes the created date (and closed date for closed rows).
- Safety: the UI previews first (`dryRun`, writes nothing) and enables Import only for the previewed file. Limits are 5 MB and 1000 rows per import. A row whose company, title and date match an existing issue is skipped, so re-importing a sheet does not duplicate; rows without a date cannot be matched. Issue numbers are reserved in one transaction and the whole import is all-or-nothing. One `AdminAudit` row (`issue.import`) is written per import.

## Exports

Three formats from the same underlying data — CSV, JSON, and `.xlsx` ([`server/reports.ts`](../src/server/reports.ts), via ExcelJS, producing a multi-sheet workbook: Issues, Comments, Assignment History, Escalations, Activity History, Attachment Metadata). All three require the `export` permission (ADMIN+), are capped at `MAX_EXPORT_ROWS` = 5000 rows (a request for more is rejected outright with the actual count in the error, not silently truncated), accept the same filter query string as the issue list, and can instead export a specific set of selected issue IDs (the checkbox column + [`components/selected-export.tsx`](../src/components/selected-export.tsx) on the issues page). Every export call writes an `AdminAudit` row.

## Backups, reminders (worker)

Covered in depth in [`architecture.md`](architecture.md#background-jobs-srcworkerindexts). In short: `runBackup()` in [`server/backup.ts`](../src/server/backup.ts) shells out to `pg_dump` and `tar`, prunes to the last 7 of each inside the container, and — if `BACKUP_OFFHOST_DIR` is set — copies both files to a second location that the 7-day cleanup never touches. See the README's [Backups & restore](../README.md#backups--restore) section for the exact restore commands.

## Audit log

Two separate audit trails, not one:
- **`ActivityLog`** — per-issue, visible to anyone who can see that issue, shown in its detail page's sidebar.
- **`AdminAudit`** — administrative actions only (company/user/settings changes, share-link create/revoke, exports, issue hard-delete), visible only at `/audit`, gated to SUPERADMIN via `audit.read`.

## Dead / partially-wired features

Kept here rather than hidden, so you know what's installed but not reachable from the UI:

- **Saved filters** — fully working model + API (`server/filters.ts`), zero UI (`/filters` redirects to `/issues`).
- **Kanban board** — `@dnd-kit/*` is installed; `/board` redirects to `/issues`; no drag-and-drop component exists.
- **Tags / Team** — `/tags` and `/team` both redirect (`/issues` and `/employees` respectively) — no tag model exists in the schema at all.

See [`known-issues.md`](known-issues.md) for the full list including non-UI issues.
