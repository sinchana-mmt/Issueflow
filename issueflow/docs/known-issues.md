# Known issues & gaps

Honest list of what's dead, incomplete, or worth fixing before relying on this further — carried over and re-verified against the current source, not guessed.

## Dead code (installed/present but unreachable)

- **`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`** in `package.json` — zero imports anywhere in `src/`. The only consumer, `/board`, is a 5-line redirect stub ([`app/(app)/board/page.tsx`](../src/app/(app)/board/page.tsx)). Either build the Kanban board or remove the dependency.
- **Saved filters** — `server/filters.ts` and its three API endpoints are fully functional; `/filters` just redirects to `/issues`. No UI ever calls `POST /api/v1/filters`.
- **`/tags`, `/team`** — both redirect stubs (`/issues`, `/employees`). No `Tag` model exists in the schema at all — this isn't a half-built feature, it's a page that was never backed by anything.

## Not atomic

- **`deleteCompany()`** ([`server/companies.ts`](../src/server/companies.ts)) loops `deleteIssue()` per issue, each in its **own** transaction:
  ```ts
  const issues = await prisma.issue.findMany({ where: { companyId }, select: { id: true } });
  for (const issue of issues) await deleteIssue(actor, issue.id);
  ```
  A failure partway through (disk error unlinking an attachment, DB hiccup) leaves the company with some issues deleted and some not, plus a partial trail of `AdminAudit` rows — and the operation isn't resumable or rolled back. A company with hundreds of issues and attachments is the realistic case where this would actually surface.

## Infra

- **Rate limiter is in-process memory** ([`lib/rate-limit.ts`](../src/lib/rate-limit.ts)) — a plain `Map` that is never pruned of expired entries and only exists per-process (so it resets on every deploy/restart, and doesn't coordinate across replicas if you ever scale `app` horizontally). It currently guards only the two unauthenticated share endpoints (comment/upload), which is exactly where an attacker rotating share tokens could grow the map unbounded over time, since expired keys are never evicted.
- **Docker image runs as root.** The [`Dockerfile`](../Dockerfile) has no `USER` instruction, so the `app` container's Next.js process runs as root inside the container. Not immediately exploitable, but it's one layer of defense-in-depth missing for free.
- **`pg_dump` receives the full `DATABASE_URL` (including the password) as a process argument** in [`server/backup.ts`](../src/server/backup.ts) — visible to anything that can read that container's process list (`docker exec ... ps aux`). Low risk on a single-host deployment, worth knowing if the host is shared.

## Test coverage

- **Unit tests** ([`src/lib/domain.test.ts`](../src/lib/domain.test.ts)) cover exactly the pure, framework-free functions: `permissions.can()`, `keys.formatIssueKey/parseIssueKey`, `workflow.canTransition`, and the `reminders.ts` date-classification helpers. 5 test cases total.
- **E2E** ([`tests/login.spec.ts`](../tests/login.spec.ts)) covers exactly one flow: sign in as the admin, land on the dashboard. It's skipped entirely if `ADMIN_EMAIL`/`ADMIN_PASSWORD` aren't set in the test environment.
- **Everything in `src/server/*.ts` is untested** — every permission check, every transaction, every state transition, the issue-number allocation race-safety, the hard-delete cascade, the share-link token flow. This is where almost all the actual business logic and risk lives; it has zero automated coverage today.

## Minor / worth knowing

- Attachments are served `inline` from the app's own origin for images and PDFs ([`server/http.ts`](../src/server/http.ts)'s `fileResponse()`) — same-origin, so a malicious SVG/PDF with embedded script has more reach than if served from a separate asset domain. `x-content-type-options: nosniff` is set on every attachment response. A site-wide CSP, X-Frame-Options, and Referrer-Policy are now set in [`next.config.ts`](../next.config.ts) — but the CSP's `script-src`/`style-src` include `'unsafe-inline'`, needed for the pre-paint dark-mode script in `layout.tsx` and a handful of dynamic inline colors (chart swatches, the active-nav indicator). A nonce-based CSP would close this but needs per-request header plumbing through middleware; today it still blocks framing, `object`/`embed`, and anything loaded from outside the app's own origin.
- `updateUser()` in [`server/users.ts`](../src/server/users.ts) has two near-identical adjacent `if` blocks handling the self vs. non-self email-change path — functionally correct but worth consolidating if you touch that function.
- `runDueReminders()` does one `prisma.notification.findUnique` per (recipient, issue) pair per cron tick to check for an existing dedup key, rather than a single batched existence check — fine at current scale, would need batching if the open-issue-with-due-date count gets large.

## Already fixed (kept here so you don't go looking for them)

- ~~Customers can never see a staff reply~~ — fixed: `Comment.internal` + the share checkbox in `IssueActions`, see [`features.md#comments`](features.md#comments--visibility).
- ~~Knowledge-base folder (`issueflow-knowledge-base/`) described a different, abandoned data model (Projects/Subtasks/Kanban) and risked confusing anyone reading it as current~~ — removed from the repo entirely.
- ~~Any HANDLER or VIEWER could see every customer company's dashboard and issues — the company dropdown was a view filter, not a security boundary~~ — fixed: per-employee `CompanyAccess` grants, default-deny, enforced at the data layer, see [`permissions.md`](permissions.md#per-company-access-companyaccess).
- ~~A share link was a single bearer token for an entire company tier — no way to restrict it to specific people~~ — fixed: optional named recipients per link, email-verified via a signed cookie, see [`features.md#share-links`](features.md#share-links).
- ~~No security response headers anywhere (no CSP, no X-Frame-Options, no Referrer-Policy)~~ — fixed in `next.config.ts`'s `headers()`, with the `unsafe-inline` tradeoff noted above.
