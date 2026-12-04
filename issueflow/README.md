# IssueFlow

Self-hosted issue tracker for **one internal organization** supporting **many customer companies**. Employees share one login system (role-based, no per-project membership). Customer companies are records in the database, not separate tenants or logins — customers get in only through a revocable share link.

> "Your work. Your issues. Your control."

Full docs live in [`docs/`](docs/):

| File | Covers |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | How the app is layered, request flow, the dependency list and what each one is for |
| [`docs/data-model.md`](docs/data-model.md) | Every database table, its fields, relations, and which feature owns it |
| [`docs/permissions.md`](docs/permissions.md) | The 4 roles × 18 actions matrix, per-company employee access, and the record-level rules on top of both |
| [`docs/features.md`](docs/features.md) | Walkthrough of every feature: issues, companies, employee access, comments, share links (incl. named-recipient gating), reminders, exports, backups |
| [`docs/api.md`](docs/api.md) | Every HTTP endpoint, method, auth requirement, and what it does |
| [`docs/known-issues.md`](docs/known-issues.md) | Dead code, gaps, and things to fix before relying on this in production |

This README is the map. Start here, then jump to the file above that answers your question.

## What it actually does, in one paragraph

Staff (role: SUPERADMIN / ADMIN / HANDLER / VIEWER) log into a shared internal app, create issues against a customer company, assign and escalate them to each other, track status through a fixed workflow, comment, attach files, and export reports. SUPERADMIN and ADMIN see every customer company; a HANDLER or VIEWER sees only the companies an admin has explicitly granted them. A customer never gets an account — instead an admin generates a tokenized link scoped to one company and a permission level (read / comment / upload), optionally restricted to named email addresses, and the customer visits that link in a browser with no login at all. Staff decide, per comment, whether a reply goes out on that link or stays internal.

## Quick start (Docker — the supported path)

```powershell
copy .env.example .env
```

Edit `.env` and set: `POSTGRES_PASSWORD` (and the same value inside `DATABASE_URL`), `BETTER_AUTH_SECRET` (32+ random characters), `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME`, and `BETTER_AUTH_URL` (must match the exact address + port used in the browser).

```powershell
docker compose up --build -d
```

Open `http://localhost:3000` and sign in with the admin account — it is created once, only if no active admin already exists. There is no public sign-up.

Four containers come up (`docker-compose.yml`):

| Service | Image | Role |
|---|---|---|
| `db` | `postgres:17` | the database; port not published to the host |
| `migrate` | built from this repo | runs `prisma migrate deploy` then [`scripts/bootstrap.ts`](scripts/bootstrap.ts) (creates the first admin), then exits — exit 0 is expected |
| `app` | built from this repo | the Next.js server, port 3000 |
| `worker` | built from this repo | `src/worker/index.ts` — due-date reminders + the nightly backup, on its own schedule via `pg-boss` |

## Local development (without Docker)

Needs Node 24+ and a reachable Postgres 17.

```powershell
npm install
copy .env.example .env   # point DATABASE_URL at your own Postgres
npm run db:migrate       # prisma migrate deploy
npm run bootstrap        # tsx scripts/bootstrap.ts — creates the first admin
npm run dev              # next dev
```

Run the worker (reminders + backups) separately if you need them locally:

```powershell
npm run worker
```

## Testing

```powershell
npm test        # vitest — src/lib/domain.test.ts, no database needed
npx playwright test   # tests/login.spec.ts — needs a running app + ADMIN_EMAIL/ADMIN_PASSWORD in env
```

Test coverage is thin — see [`docs/known-issues.md`](docs/known-issues.md#test-coverage) for exactly what is and isn't covered.

## Backups & restore

The worker writes a `pg_dump` and an attachments `tar.gz` daily at `BACKUP_CRON` (default 02:15 UTC), keeping the last 7 of each inside the container, plus an uncapped copy in `BACKUP_OFFHOST_DIR` (`./offhost-backups` on the host by default — point this at real off-host storage before relying on it).

```powershell
# run one immediately
docker compose exec worker npm run backup

# copy out
docker compose cp worker:/data/backups ./backups
```

Restore:

```powershell
docker compose stop app worker
Get-Content .\backups\issueflow-YYYY-MM-DD.sql -Raw | docker compose exec -T db psql -U issueflow -d issueflow
docker compose cp .\backups\attachments-YYYY-MM-DD.tar.gz worker:/tmp/attachments.tar.gz
docker compose exec worker sh -c "mkdir -p /data/attachments && tar -xzf /tmp/attachments.tar.gz -C /data/attachments"
docker compose start app worker
```

Full details: [`docs/features.md#backups`](docs/features.md#backups-reminders-worker).

## Reminders

In-app only (no email/SMS) — see [`docs/features.md#reminders`](docs/features.md#backups-reminders-worker). Runs every `REMINDER_CRON` (default every 15 minutes), notifying the assignee and reporter when a due date is tomorrow, today, or overdue, in the organization's configured timezone (Settings page). Reminders never change status, assignee, or priority — informational only.

## Security

- **Secrets never leave this machine by default.** `.env` is excluded from both git (`.gitignore`) and the Docker build context (`.dockerignore`) — only `.env.example`, which holds placeholders, is tracked or copied into the image. Never commit a real `.env`, and never paste its contents anywhere outside your own `.env` file.
- **Security response headers** are set site-wide in [`next.config.ts`](next.config.ts): a Content-Security-Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Strict-Transport-Security`. See [`docs/known-issues.md`](docs/known-issues.md) for the one documented tradeoff (`'unsafe-inline'` for a handful of inline styles/scripts).
- **Per-company employee access** restricts what a HANDLER or VIEWER can see to companies an admin has granted them — default-deny, enforced at the data layer, not just hidden in the UI. See [`docs/permissions.md`](docs/permissions.md#per-company-access-companyaccess).
- **Share links** are capability tokens (32 random bytes, stored only as a SHA-256 hash) that can additionally be restricted to named email recipients, each verified before any content is reachable. See [`docs/features.md#share-links`](docs/features.md#share-links).
- The public, unauthenticated endpoints (`/api/health`, and the three `/api/share/[token]/...` routes) are rate-limited; everything under `/api/v1` requires a signed-in session.

## Repository layout

```
issueflow/                  the Next.js app (this README's folder)
├── docs/                   full documentation — start here for detail
├── prisma/                 schema + migrations
├── scripts/                bootstrap.ts (first admin), backup.ts, set-passwords.ts (legacy role migration)
├── src/
│   ├── app/                routes: (app)/ staff pages, api/, share/ customer pages, login/
│   ├── components/         client ("use client") React components
│   ├── lib/                pure, framework-free logic — validation, permissions, constants
│   ├── server/             business logic — every write wrapped in a Prisma transaction
│   └── worker/             the standalone cron process (index.ts)
└── tests/                  Playwright e2e (login.spec.ts)
```
