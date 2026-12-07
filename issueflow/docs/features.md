# Features

Every feature, what it does, where it lives, and anything non-obvious about how it behaves.

## Issues

**Create** — [`server/issues.ts`](../src/server/issues.ts) `createIssue()`. Requires `issue.create`. The issue number is allocated inside the same transaction as the insert (`company.update({ nextIssueNumber: { increment: 1 } } )`), so two simultaneous creates against the same company can never collide, and a deleted issue's number is never reused. If an assignee is set at creation, that also requires `issue.assign` and writes an `Assignment` row plus an `ASSIGNED` notification. Every active ADMIN/SUPERADMIN except the creator gets an `ISSUE_CREATED` notification.

The form also takes an optional **Branch** (the dropdown lists the active branches of the chosen company) and **Reported on**, the date and time the customer raised it, in the organisation timezone (default now, not in the future). A branch of another company is rejected with a validation error. **Duplicates are allowed**: the same title on the same day in the same company simply creates another issue.

**Edit** — `updateIssue()` in the same file. Title/description/due-date/branch/reported-date changes require `canEditIssue()` (assignee, reporter, or ADMIN+); status/priority changes require `canChangeStatus()` (assignee or ADMIN+ — see [`permissions.md`](permissions.md)). Status changes are constrained by a fixed state machine, [`lib/workflow.ts`](../src/lib/workflow.ts):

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

**List & search** — [`lib/issue-query.ts`](../src/lib/issue-query.ts) parses the URL query string into a typed filter object and builds the Prisma `where`/`orderBy`. The free-text search (`q`) matches title, description, company name/key/compId, branch code/name, reporter name, and assignee name — and separately recognizes an exact issue key (`ACME-0001`) via [`lib/keys.ts`](../src/lib/keys.ts)'s `parseIssueKey()` and matches that precisely. Filterable by company, branch (or "no branch"), status, priority, assignee (including "unassigned"), reporter, escalation target, **reported** and closed date ranges, and archived state (`active`/`archived`/`all`). Date filters cover whole days **in the organisation timezone** (`AppSetting.timezone`): with `Asia/Kolkata`, an issue reported at 01:00 IST on 5 Dec is found under 5 Dec even though it is 4 Dec in UTC. (The URL parameters keep their old names `createdFrom`/`createdTo`; `sort=createdAt` is read as `reportedAt`.) Sort always ends with the issue id, so pages are stable. Pagination is page+pageSize (max 100/page). The list shows Branch, Reported and Updated columns.

**Who sees which issues** — HANDLER/VIEWER see every issue of a granted company plus any issue they are assignee, reporter or escalation target of, in the list, "My issues", the dashboard, reports and exports alike.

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

`@name` mentions (`findMentions()` in [`server/notifications.ts`](../src/server/notifications.ts)) match active users' **full names**, so `@Ada Lovelace` works; longer names win, so `@Ann Lee` does not also notify "Ann". A mentioned user is notified only if they could open the issue: ADMIN/SUPERADMIN, a participant of the issue, or holding `CompanyAccess` to its company. Otherwise the comment text never reaches them.

Deleting a comment: your own, any role — or `comment.delete` (ADMIN+) for anyone's.

## Attachments

`saveAttachment()` ([`server/attachments.ts`](../src/server/attachments.ts)) for staff, `shareUpload()` ([`server/share.ts`](../src/server/share.ts)) for customers (requires the `UPLOAD` tier on the share link). Validation in [`lib/files.ts`](../src/lib/files.ts) is three layers deep for every file:
1. Extension must be in an allow-list (png, jpg/jpeg, webp, pdf, txt, csv, docx, xlsx, zip) **and**
2. the declared MIME type must match that extension **and**
3. the actual file bytes must start with the correct magic number (checked for png/jpeg/pdf/zip-family) — so a `.png` that is actually an executable with a renamed extension is rejected.

Max size: 20 MB (`MAX_ATTACHMENT_BYTES` in [`lib/constants.ts`](../src/lib/constants.ts)). Stored on disk as `{uuid}.{ext}` under `ATTACHMENT_DIR`, decoupled from the original filename, which only exists in the database — this makes path traversal and filename collisions both structurally impossible (`storedPath()` in `attachments.ts` also independently re-validates the resolved path stays inside the attachment root). Delete: uploader (any role) or `attachment.delete` (ADMIN+).

**Download** (`GET /api/v1/attachments/:id`) requires being a participant of the issue or having access to its company; anyone else gets 404.

**Shared with the customer?** Each staff upload has a "Share with customer" checkbox (off by default). Only shareable attachments, of non-archived issues, are listed and served through share links; customer uploads are always shareable. The staff view labels shared files "visible to customer".

**Per-company storage limit** — optional `COMPANY_STORAGE_LIMIT_MB` (unset = unlimited) caps the total size of one company's attachments; an upload that would pass it is rejected with a message giving the used and allowed MB. The 20 MB per-file limit applies regardless.

## Share links

A share link is the **only** way a customer ever interacts with the system — there is no customer account, login, or password anywhere in this flow.

**Creating one** (`createShareLink()`, requires `share.manage`, ADMIN+): generates 32 random bytes ([`lib/share-token.ts`](../src/lib/share-token.ts)), shows the raw token to the admin **exactly once** at creation time, and stores only its SHA-256 hash. A database compromise alone cannot produce a working link from the stored data. Scoped to exactly one company, with a permission tier, an optional expiry, and optional named recipients (below).

**Three tiers**, each a strict superset of the one before (see [`permissions.md`](permissions.md) for the rank logic):
- `READ` — browse that company's non-archived issues with their public (non-internal) comments and shareable attachments, nothing else. Archived issues return 404.
- `COMMENT` — also post comments (always customer-visible, `internal: false`), rate-limited to 30 per 10 minutes per link and visitor IP.
- `UPLOAD` — also attach files, rate-limited to 20 per 10 minutes per link and visitor IP.

Rate limits are keyed by token plus client IP, so one visitor cannot lock everyone else out of a link. The IP comes from `X-Forwarded-For` only when `TRUSTED_PROXY=1` (one reverse proxy in front); otherwise all visitors of a link share one budget.

**Revoking** sets `revokedAt`; combined with an optional `expiresAt`, `resolveShareLink()` checks both on every single request — a revoked or expired token is rejected immediately, no caching of "is this link still good."

**Restricting to named people**, i.e. "only a few people outside the company" rather than anyone holding the URL. On the company page's share-link form, an admin can list one or more email addresses (`ShareLinkRecipient`). A link created with **no** recipients behaves exactly as before — open to anyone holding the URL, fully backward compatible with existing links. A link created **with** recipients is gated:

1. Every visitor-facing share route goes through `assertShareAccess(token)` in [`server/share.ts`](../src/server/share.ts) instead of the bare `resolveShareLink()` — the issue list, a single issue, posting a comment, uploading a file, and downloading an attachment all go through it.
2. If the link has recipients and the visitor hasn't verified one yet, the page renders [`components/recipient-gate.tsx`](../src/components/recipient-gate.tsx) — an email field — instead of any content.
3. Submitting it calls `POST /api/share/[token]/verify`. A match sets an HttpOnly cookie: the token's hash and the verified email, HMAC-signed with `BETTER_AUTH_SECRET` ([`lib/share-recipient.ts`](../src/lib/share-recipient.ts)) so it can't be forged and can be checked without a server-side session table. A mismatch returns a generic rejection — it doesn't confirm or deny that the link is gated at all, and the attempt is rate-limited (10 per 10 minutes per link and IP). The cookie is `Secure` only when `BETTER_AUTH_URL` starts with `https://`, so gated links also open over plain `http://<server>:3001`.
4. The cookie is scoped to the whole site (`path: "/"`), not just `/share/[token]`, because it must reach both the page (`/share/[token]/...`) and the API routes (`/api/share/[token]/...`), which don't share a path prefix. This is safe because the cookie's *name* embeds the link's token hash — it cannot be replayed against a different link.
5. **Access code (optional).** Ticking "require an access code" when creating a link generates an 8-character code (no look-alike characters), shown once next to the link and stored only as a scrypt hash. Give it to the customer separately (phone, chat). Visitors must then enter the code, plus a listed email if the link has recipients. Nothing is emailed; the site has no SMTP. Changing a link's code invalidates visitors' earlier cookies.
6. **Comment author.** When a link has recipients, customer comments and uploads are attributed to the verified email; the name box is hidden and any typed name is ignored. Open links still ask for a name.
7. Admins can add or remove recipients on an existing link from the company page at any time ([`components/manage.tsx`](../src/components/manage.tsx)'s `ShareRecipients`); each change is audited (`share.recipient.add` / `share.recipient.remove`).

Pages: [`app/share/[token]/page.tsx`](../src/app/share/%5Btoken%5D/page.tsx) (the company's issue list) and [`app/share/[token]/issues/[issueId]/page.tsx`](../src/app/share/%5Btoken%5D/issues/%5BissueId%5D/page.tsx) (one issue, with the comment/upload form from [`components/share-panel.tsx`](../src/components/share-panel.tsx)).

## Per-company employee access

Full detail in [`permissions.md`](permissions.md#per-company-access-companyaccess) — summarized here because it touches nearly every list/detail endpoint. A HANDLER or VIEWER sees only companies an ADMIN/SUPERADMIN has explicitly granted them (`CompanyAccess`, default-deny); ADMIN/SUPERADMIN always see every company. Enforced at the data layer — the dashboard, the issues list, exports, reports, and direct `GET` of a specific company or issue all apply the same scope, so a restricted employee hitting an inaccessible record directly by ID gets a 404, not just a hidden menu item. One override: being the assignee, reporter, or escalation target of a specific issue opens that one issue, and shows it in their lists and dashboard, even without a grant for its company (`isIssueParticipant()` and `issueCompanyScopeWhere()`), so an assignment never hands someone a ticket they can't find. No other issue of that company becomes visible.

Managed from each company's page (`CompanyAccessPanel` in [`components/manage.tsx`](../src/components/manage.tsx)): a checkbox per active Handler/Viewer, `POST`/`DELETE /api/v1/companies/:id/access`. An employee's own page shows which companies they've been granted, read-only.

## Notifications

In-app only — [`server/notifications.ts`](../src/server/notifications.ts) + `notifyParticipants()` in [`server/participants.ts`](../src/server/participants.ts), which fans one event out to the issue's assignee, reporter, and escalation target (minus whoever triggered it). Read/unread state per user, a bell icon with an unread count in the header ([`components/shell.tsx`](../src/components/shell.tsx)), and a dedicated `/notifications` page. 13 notification types — see the enum table in [`data-model.md`](data-model.md).

## Due-date reminders

`runDueReminders()` in [`server/reminders.ts`](../src/server/reminders.ts), triggered by the worker on `REMINDER_CRON` (default every 15 minutes). For every open issue with a due date, classifies it as `overdue` / `today` / `tomorrow` / `later` **in the organization's configured timezone** ([`lib/reminders.ts`](../src/lib/reminders.ts)'s `classifyDue()`, using `Intl.DateTimeFormat` against the `Settings` timezone, not the server's local time or UTC). Notifies the assignee and reporter. A deterministic dedup key (`userId:issueId:kind:date`) means a repeated or overlapping cron run can never send the same reminder twice — it's an idempotent `upsert`, not a fire-and-hope send. **Reminders are purely informational**: they never change status, assignee, or priority.

## Reports & dashboard

`getDashboard()` in [`server/dashboard.ts`](../src/server/dashboard.ts) computes, in one batch of parallel queries: total/open/pending/in-progress/closed counts, a status breakdown (rendered as the pie chart — [`components/status-pie.tsx`](../src/components/status-pie.tsx)), a priority breakdown, per-company and per-branch issue counts, the 8 most recently updated issues, the 8 most recent activity-log entries, per-employee open-issue workload, and three focused lists: assigned-to-me, unassigned, escalated. Everything respects the selected company filter (`companyContext()` — a cookie, see below) when one is set; once a company is selected, a branch dropdown narrows the dashboard to one branch (or "no branch").

`reportSummary()` in [`server/reports.ts`](../src/server/reports.ts) adds a 12-month opened-vs-closed trend on top of the same dashboard data, shown on `/reports`. "Opened" counts issues by `reportedAt` and "closed" by `closedAt`, both bucketed into calendar months of the organisation timezone.

## Branches

A customer company can have branches (sites or plants, such as `K-01`, `K-09`), managed on the company page: add (code + name + optional contact), edit, archive/restore, under `company.manage`. An issue may name one active branch of its own company. Branch shows on the issue page and list, can be filtered and searched, is a column in CSV/JSON/XLSX exports, and is grouped on the dashboard. Archived branches stay on the issues that use them but are not offered for new ones.

**Merging companies into branches** — if one customer was set up as several companies, `scripts/merge-companies-into-branches.ts mapping.json [--dry-run]` with `{ "KAYNES": ["K01", "K09"] }` turns each source company into a branch of the target (branch code = source key). Its issues, share links and access grants move over; issues get the target's next numbers in reported-date order, with the old ID kept as a `COMPANY_MERGED` activity entry. One transaction; `--dry-run` runs everything and rolls back. Moved share links then see all of the target's issues (the script warns).

`--title-tags KAYNES [--dry-run]` instead converts `[K-01] Title` prefixes left by older imports into branches and strips them from titles.

## Dates and the organisation timezone

Set under Settings (an IANA name such as `Asia/Kolkata`). Every date in the app and on share pages is shown in it; the Reported/Closed filters cover whole days in it; report months use it; Excel dates are read as wall time in it. Stored values stay UTC instants.

## Company selection (the header dropdown)

[`src/lib/company.ts`](../src/lib/company.ts) defines one cookie name (`issueflow_company`); `POST /api/company` sets it, `companyContext(actor)` in [`server/companies.ts`](../src/server/companies.ts) reads it back on every page load to scope the dashboard and default the issue-list filter, from the set of companies that actor can see (see [Per-company employee access](#per-company-employee-access) above). **The cookie itself is only a view convenience, not a security boundary** — it just remembers which already-visible company is selected; it has no power to show a HANDLER or VIEWER a company they have not been granted.

## Excel import

ADMIN+ (`issue.import`) can bulk-add issues from an `.xlsx` file: the **Upload Excel issue tracker** panel at the top of `/issues` (component [`components/import-issues.tsx`](../src/components/import-issues.tsx)), backed by `POST /api/v1/issues/import` (multipart: `file`, `companyId` (or `compId`, the customer reference), `dryRun`, `createMissingBranches`). Parsing lives in [`lib/issue-import.ts`](../src/lib/issue-import.ts), the write in [`server/import.ts`](../src/server/import.ts).

- The panel links a downloadable template (`GET /api/v1/issues/import-template.xlsx`): an `Issues` sheet with the tracker headers and Status/Priority dropdowns, plus an `Instructions` sheet. The template ships without an example row so nothing is imported by accident.
- Everything lands in the one company chosen in the form. The first sheet with a header row (searched in the first 10 rows) and at least one data row is used. Headers are matched case-insensitively: Issue/Title (required), Status, Priority, Description/Details, Branch (or Site), Solution, Comments, Frequency, Person contacted, Customer, Date and Time, Sl no.
- **Customer-visible vs staff-only.** The description holds only the issue text and Details, because customers can read it through share links. Person contacted, Solution, Comments, Frequency, the customer and date as written, and the source row go into **one internal (staff-only) comment** per issue. `scripts/move-import-notes.ts [--dry-run]` moved these sections out of descriptions written by older imports (it is idempotent).
- Mapping: the issue text is the title. Status `completed`/`compete`/`done` becomes Closed, `in progress` In Progress, unknown values Open with a warning; priority defaults to P3. The importing user is recorded as reporter.
- **Dates**: the Date column becomes `reportedAt`, read as wall time in the organisation timezone; an unreadable date falls back to the import time with a warning. `createdAt` is always the import time. Closed rows are closed at the import time (the sheet has no closing date).
- **Branch**: matched against the company's branches by code (`K-01`, `k01` and `K 01` are the same) or name. If the Branch cell is empty, a single bracketed site code in Customer (`Kaynes(K-01)`) is used. Unknown branches are warnings and the row is imported without one, unless "create missing branches" is ticked; archived branches are not used.
- **Every row is imported**, including rows that look like issues already in the system: duplicates are allowed.
- Safety: the UI previews first (`dryRun`, writes nothing) and enables Import only for the previewed file and options. The preview shows the IDs the import will use (the same allocation rule; they move up only if someone adds an issue to that company in between). Limits are 5 MB and 1000 rows per import. Issue numbers are reserved in one transaction and the whole import is all-or-nothing. Admins get one summary notification; one `AdminAudit` row (`issue.import`) is written per import.

## Exports

Three formats from the same underlying data — CSV, JSON, and `.xlsx` ([`server/reports.ts`](../src/server/reports.ts), via ExcelJS, producing a multi-sheet workbook: Issues, Comments, Assignment History, Escalations, Activity History, Attachment Metadata). All three require the `export` permission (ADMIN+), are capped at `MAX_EXPORT_ROWS` = 5000 rows (a request for more is rejected outright with the actual count in the error, not silently truncated), accept the same filter query string as the issue list (including `branchId`), include Branch and Reported columns, prefix any cell starting with `=`, `+`, `-`, `@`, tab or CR with `'` in CSV so spreadsheets do not run it as a formula, and can instead export a specific set of selected issue IDs (the checkbox column + [`components/selected-export.tsx`](../src/components/selected-export.tsx) on the issues page). Every export call writes an `AdminAudit` row.

## Backups, reminders (worker)

Covered in depth in [`architecture.md`](architecture.md#background-jobs-srcworkerindexts). In short: `runBackup()` in [`server/backup.ts`](../src/server/backup.ts) dumps the database with `pg_dump` on every run and archives all attachments with `tar` only every `ATTACHMENT_BACKUP_DAYS` (default 7). File names carry the time (`issueflow-2026-12-07T02-15-00Z.sql`), so a manual backup never overwrites the nightly one, and an existing file is never overwritten. It keeps `BACKUP_KEEP` (default 7) of each kind in `BACKUP_DIR` and, if `BACKUP_OFFHOST_DIR` is set, copies there and keeps `BACKUP_OFFHOST_KEEP` (default 30).

## Disk space

Admins see a banner at the top of every page when the attachment or backup folder has under 15% free. `GET /api/v1/system/storage` (admins only) returns free and total space per folder; `/api/health` stays public and reveals nothing. Docker logs rotate at 10 MB × 3 files per service. See the README's [Backups & restore](../README.md#backups--restore) section for the exact restore commands.

## Audit log

Two separate audit trails, not one:
- **`ActivityLog`** — per-issue, visible to anyone who can see that issue, shown in its detail page's sidebar.
- **`AdminAudit`** — administrative actions only (company/user/settings changes, share-link create/revoke, exports, issue hard-delete), visible only at `/audit`, gated to SUPERADMIN via `audit.read`.

## Removed

Saved filters (model and API), the `/board`, `/tags`, `/team` and `/filters` redirect pages, and the unused `@dnd-kit/*` packages were removed in December 2026. See [`known-issues.md`](known-issues.md) for what is still open.
