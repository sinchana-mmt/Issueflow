# API reference

## How this is dispatched

Every `/api/v1/*` call — regardless of method — goes through one wrapper, `api()` in [`src/server/http.ts`](../src/server/http.ts), before it ever reaches the route table in [`src/app/api/v1/[...path]/route.ts`](../src/app/api/v1/%5B...path%5D/route.ts):

1. `requireActor()` — **every single endpoint below requires a logged-in session.** There is no public endpoint under `/api/v1`. A missing/invalid session short-circuits to `401 UNAUTHORIZED` before the route table is even consulted.
2. The matching route's handler runs, usually calling straight into one `src/server/*.ts` function.
3. Success → `{ success: true, data, message }`. Failure → `{ success: false, error: { code, message } }`, with the HTTP status set from the thrown `AppError` (or `500` for anything unexpected).

Per-endpoint role/permission requirements are enforced *inside* the handler (via `assertCan()`), not in the route table — see [`permissions.md`](permissions.md) for exactly which role each one needs.

## Dashboard & reports

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/dashboard?companyId=` | `getDashboard()` | any logged-in role |
| GET | `/api/v1/reports?companyId=` | `reportSummary()` | any logged-in role |
| GET | `/api/v1/audit` | `AdminAudit`, last 200 | `audit.read` (SUPERADMIN) |

## Users / employees

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/users` | `listUsers()` | any logged-in role |
| GET | `/api/v1/people` | `listPeople()` — active users only, for assignee/reporter dropdowns | any logged-in role |
| GET | `/api/v1/users/:id` | `getEmployee()` | any logged-in role |
| POST | `/api/v1/users` | `createUser()` | `user.manage` |
| PATCH | `/api/v1/users/:id` | `updateUser()` | `user.manage`, or self for name/email |
| DELETE | `/api/v1/users/:id` | `deleteUser()` | `user.manage` |
| POST | `/api/v1/users/me/password` | `changeOwnPassword()` | self only — any logged-in role |

## Customer companies

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/companies?q=` | `listCompanies()` | any logged-in role |
| POST | `/api/v1/companies` | `createCompany()` | `company.manage` |
| GET | `/api/v1/companies/:id` | `getCompany()` | any logged-in role |
| PATCH | `/api/v1/companies/:id` | `updateCompany()` | `company.manage` |
| DELETE | `/api/v1/companies/:id` | `deleteCompany()` — cascades to hard-deleting every issue, see `known-issues.md` | `company.manage` |
| POST | `/api/v1/companies/:id/share-links` | `createShareLink()` — body may include `recipients: string[]` | `share.manage` |
| POST | `/api/v1/share-links/:id/revoke` | `revokeShareLink()` | `share.manage` |
| GET | `/api/v1/companies/:id/access` | `listCompanyAccess()` — every active Handler/Viewer, with `hasAccess` | `company.access.manage` |
| POST | `/api/v1/companies/:id/access` | `grantCompanyAccess()` — body `{userId}` | `company.access.manage` |
| DELETE | `/api/v1/companies/:id/access/:userId` | `revokeCompanyAccess()` | `company.access.manage` |
| POST | `/api/v1/share-links/:id/recipients` | `addShareRecipient()` — body `{email}` | `share.manage` |
| DELETE | `/api/v1/share-links/:id/recipients/:recipientId` | `removeShareRecipient()` | `share.manage` |

## Issues

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/issues?...` | `issuesFromRequest()` — see `lib/issue-query.ts` for every supported filter param | any logged-in role |
| POST | `/api/v1/issues` | `createIssue()` | `issue.create` |
| POST | `/api/v1/issues/import` | `importIssues()` — multipart form: `file` (.xlsx), `companyId`, `dryRun` (`"true"` previews without saving); see `features.md#excel-import` | `issue.import` (ADMIN+) |
| GET | `/api/v1/issues/import-template.xlsx` | `buildImportTemplate()` — blank template (Issues + Instructions sheets, Status/Priority dropdowns) | `issue.import` (ADMIN+) |
| GET | `/api/v1/issues/:id` | `getIssue()` | any logged-in role |
| PATCH | `/api/v1/issues/:id` | `updateIssue()` | `canEditIssue` / `canChangeStatus` — see `permissions.md` |
| DELETE | `/api/v1/issues/:id` | `deleteIssue()` — **hard delete**, irreversible | `issue.archive` |
| POST | `/api/v1/issues/:id/assign` | `assignIssue()` | `issue.assign` |
| POST | `/api/v1/issues/:id/escalate` | `escalateIssue()` | `issue.escalate` |
| GET | `/api/v1/issues/:id/activity` | the issue's `ActivityLog` entries | any logged-in role |

## Comments & attachments

| Method | Path | Calls | Needs |
|---|---|---|---|
| POST | `/api/v1/issues/:id/comments` | `addComment()` — body `{body, internal?}`; `internal: false` shares the reply with the customer, see `features.md#comments` | `comment.create` |
| DELETE | `/api/v1/comments/:id` | `deleteComment()` | own comment, or `comment.delete` |
| POST | `/api/v1/issues/:id/attachments` | `saveAttachment()` — multipart form, field `file` | `attachment.upload` |
| GET | `/api/v1/attachments/:id` | streams the file (inline for images/PDF, attachment otherwise) | any logged-in role |
| DELETE | `/api/v1/attachments/:id` | `deleteAttachment()` | own upload, or `attachment.delete` |

## Notifications & saved filters

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/notifications` | `listNotifications()` | any logged-in role |
| POST | `/api/v1/notifications/read` | `markRead()` — body `{id}` or `{all: true}` | any logged-in role |
| GET | `/api/v1/filters` | `listFilters()` — own filters only | any logged-in role |
| POST | `/api/v1/filters` | `createFilter()` | any logged-in role |
| DELETE | `/api/v1/filters/:id` | `deleteFilter()` — own only | any logged-in role |

## Settings

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/settings` | `settingsView()` | any logged-in role |
| PATCH | `/api/v1/settings` | `updateSettings()` — org name + timezone | `settings.update` (SUPERADMIN) |

## Exports

| Method | Path | Calls | Needs |
|---|---|---|---|
| GET | `/api/v1/exports/issues.csv?...` | `exportIssues()` → CSV | `export` |
| GET | `/api/v1/exports/issues.json?...` | `exportIssues()` → JSON | `export` |
| GET | `/api/v1/exports/issues.xlsx?...` | `exportIssues()` + `buildWorkbook()` → multi-sheet XLSX | `export` |

All three accept the same query parameters as `GET /api/v1/issues`, capped at 5000 rows (`MAX_EXPORT_ROWS`).

## Outside `/api/v1` — different auth models entirely

These don't go through `api()` / `requireActor()` at all — each has its own auth:

| Method | Path | Auth model |
|---|---|---|
| GET, POST | `/api/auth/[...all]` | better-auth's own handler (`toNextJsHandler`) — sign-in, sign-out, session, password change |
| POST | `/api/company` | requires a session (sets the company-filter cookie) |
| GET | `/api/health` | **public**, no auth — `SELECT 1` against the database, used by Docker's healthcheck |
| GET | `/api/share/[token]/attachments/[id]` | share-token auth (`resolveShareLink`), no user session |
| POST | `/api/share/[token]/issues/[issueId]/comments` | share-token auth, needs `COMMENT`+ tier, rate-limited 30/10min per token |
| POST | `/api/share/[token]/issues/[issueId]/attachments` | share-token auth, needs `UPLOAD` tier, rate-limited 20/10min per token |
| POST | `/api/share/[token]/verify` | share-token auth only — checks an email against the link's recipients (if any), sets the verification cookie on a match, rate-limited 10/10min per token. See [`features.md#share-links`](features.md#share-links). |

All of the `/api/share/[token]/...` rows above, plus `GET /share/[token]` and `GET /share/[token]/issues/[issueId]`, go through `assertShareAccess()` — if the link has named recipients and this visitor hasn't verified one, every one of them responds as gated (the page renders the email form; the API routes return `401 RECIPIENT_REQUIRED`) rather than its normal content.

The rate limiter ([`lib/rate-limit.ts`](../src/lib/rate-limit.ts)) is a plain in-process `Map` — see [`known-issues.md`](known-issues.md) for its limits.

## Response envelope

Every `/api/v1/*` response (success or failure) has this shape — see [`lib/ui.ts`](../src/lib/ui.ts)'s `send()` helper, which every client component uses:

```ts
// success
{ "success": true, "data": <anything>, "message": "Operation completed successfully" }

// failure
{ "success": false, "error": { "code": "VALIDATION_ERROR" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "RATE_LIMITED" | "UNAUTHORIZED" | "RECIPIENT_REQUIRED" | "INTERNAL_ERROR", "message": "..." } }
```
