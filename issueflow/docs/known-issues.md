# Known issues & gaps

An honest list of what is incomplete or worth fixing, checked against the current source.

## Infra

- **Rate limiter is in-process memory** ([`lib/rate-limit.ts`](../src/lib/rate-limit.ts)). It is keyed by share token plus client IP and swept of expired entries every minute, but it lives in one process: it resets on restart and does not coordinate across replicas if `app` is ever scaled horizontally. Behind a reverse proxy, set `TRUSTED_PROXY=1` or every visitor shares one limit per link.
- **`pg_dump` receives the full `DATABASE_URL` (including the password) as a process argument** in [`server/backup.ts`](../src/server/backup.ts), visible to anything that can read the worker container's process list. Low risk on a single-host deployment.
- **Database `user.role` default is `MEMBER`**, left over from the first migration; the Prisma schema says `HANDLER`. The app always sets a role explicitly when it creates a user, so nothing reads the default today. `prisma migrate diff` reports it (and the hand-written trigram index on `Issue.title`, which is intended).
- **Disk-space warning is per folder, not per volume type.** `GET /api/v1/system/storage` and the admin banner use `statfs` on the attachment and backup folders. On Docker Desktop (Windows/macOS) named volumes live inside the WSL2/VM disk, so the figure is that virtual disk's free space, not the host drive's.

## Data

- **Share links moved by `scripts/merge-companies-into-branches.ts`** now show every issue of the target company, not only the former company's issues. The script prints a warning per moved link; revoke them if that is not wanted.
- **Issues with several site codes** in an old imported title (`[K-01/K-09] ...`) are not turned into branches by `--title-tags`; set their branch by hand.

## Test coverage

- **Unit tests** (`npm test`, vitest, `src/**/*.test.ts`): 113 tests in 14 files. They cover the pure helpers (permissions, keys, workflow, reminders, timezone maths, CSV, rate limiter, share codes and cookies, startup secret checks, Excel parsing) and the server functions changed in the December 2026 fixes, with Prisma mocked: attachments, share links, comments and mentions, issues, import, branches, dashboard and reports, company delete, merge script logic, backups and storage.
- **Not unit-tested**: assignments, escalations, users, settings updates, reminders delivery, and the route handlers themselves. Prisma queries are checked for their arguments, not run against a database.
- **E2E** ([`tests/login.spec.ts`](../tests/login.spec.ts)): one Playwright flow (sign in, see the dashboard), skipped unless `ADMIN_EMAIL`/`ADMIN_PASSWORD` are set. Run it with `npx playwright test`; it is not part of `npm test`.

## Minor / worth knowing

- Attachments are served `inline` from the app's own origin for images and PDFs. `x-content-type-options: nosniff` is set, and a site-wide CSP, X-Frame-Options and Referrer-Policy are set in [`next.config.ts`](../next.config.ts), but the CSP allows `'unsafe-inline'` scripts and styles (pre-paint theme script, inline chart colours).
- `updateUser()` in [`server/users.ts`](../src/server/users.ts) has two near-identical adjacent `if` blocks for the email-change path; functionally correct.
- `runDueReminders()` checks dedup keys one notification at a time; fine at current scale.
- Import preview numbers are the next free numbers at preview time. If someone creates an issue in the same company between preview and import, the real numbers move up by that many.

## Fixed (kept so you don't go looking)

- ~~Any logged-in employee could download any attachment~~: download now requires issue participation or company access, else 404.
- ~~Customers saw every attachment and imported Solution/Comments/Contact text through share links~~: attachments have a `shareable` flag; import notes go to an internal comment; `scripts/move-import-notes.ts` moved the old ones.
- ~~A placeholder or build-time `BETTER_AUTH_SECRET` could reach production~~: the app, worker and bootstrap refuse to start.
- ~~Email-gated share links could not open over plain HTTP~~: cookie `secure` follows `BETTER_AUTH_URL`.
- ~~Share-link rate limiter keyed by token only and never pruned~~: keyed by token plus IP, swept.
- ~~CSV export formula injection~~: cells starting with `= + - @`, tab or CR get a leading `'`.
- ~~Mentions notified people who could not open the issue; multi-word names did not work~~.
- ~~Containers ran as root~~: `app` and `worker` run as `node`.
- ~~Assigned issues invisible in the assignee's lists and dashboard~~: list scope includes issues the actor takes part in.
- ~~Date filters, displayed dates and report months used UTC~~: they use the organisation timezone.
- ~~Imports backdated `createdAt` and skipped "duplicates"~~: imports set `reportedAt`, every row is imported.
- ~~`deleteCompany()` deleted issues one transaction at a time~~: one transaction, files removed after commit.
- ~~Backups grew without limit off-host and overwrote each other on the same day~~: keep counts, time stamps, attachment archives every N days.
- ~~Dead code: `@dnd-kit/*`, `/board`, `/tags`, `/team`, `/filters`, saved filters~~: removed (migration `20261210000000_drop_saved_filters`).
- ~~`npm test` ran the Playwright spec and failed~~: vitest only includes `src/**/*.test.ts`.
