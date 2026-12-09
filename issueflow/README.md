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
| [`docs/known-issues.md`](docs/known-issues.md) | Known gaps and things to fix before relying on this further |

This README is the map. Start here, then jump to the file above that answers your question.

## What it actually does, in one paragraph

Staff (role: SUPERADMIN / ADMIN / HANDLER / VIEWER) log into a shared internal app, create issues against a customer company (optionally one of its branches, such as a plant `K-01`), import them in bulk from Excel, assign and escalate them to each other, track status through a fixed workflow, comment, attach files, and export reports. Every employee sees every customer company and the same dashboard; a HANDLER works on issues (including assigning them) and a VIEWER only reads them, while companies, employees and reports are admin-only. A customer never gets an account — instead an admin generates a tokenized link scoped to one company and a permission level (read / comment / upload), optionally restricted to named email addresses, and the customer visits that link in a browser with no login at all. Staff decide, per comment, whether a reply goes out on that link or stays internal.

## Quick start (Docker — the supported path)

```powershell
copy .env.example .env
```

Edit `.env` and set: `POSTGRES_PASSWORD` (and the same value inside `DATABASE_URL`), `BETTER_AUTH_SECRET` (generate a unique value with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` and replace the example placeholder), `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME`, and `BETTER_AUTH_URL`.

> **`BETTER_AUTH_URL` must be exactly the address you type in the browser, port included: `http://<server>:3001` (or the reverse proxy's public `https://` address).** If it does not match, sign-in fails. The app is published on host port **3001** (container port 3000); the port is set only in `docker-compose.yml`, never in the code. `BETTER_AUTH_SECRET` must be 32+ random characters: the app and worker refuse to start in production with a short, placeholder or build-time secret.

```powershell
docker compose up --build -d
```

Open `http://localhost:3001` and sign in with the admin account — it is created once, only if no active admin already exists. There is no public sign-up.

Four containers come up (`docker-compose.yml`):

| Service | Image | Role |
|---|---|---|
| `db` | `postgres:17` | the database; port not published to the host |
| `migrate` | built from this repo | runs `prisma migrate deploy` then [`scripts/bootstrap.ts`](scripts/bootstrap.ts) (creates the first admin), then exits — exit 0 is expected |
| `app` | built from this repo | the Next.js server, host port 3001 (container port 3000) |
| `worker` | built from this repo | `src/worker/index.ts` — due-date reminders + the nightly backup, on its own schedule via `pg-boss` |

## Deployment notes

- **TLS reverse proxy required for customers.** The app speaks plain HTTP on port 3001. Put nginx or Caddy in front with `<server>:3001` as the upstream, terminate HTTPS there, and set `BETTER_AUTH_URL` to the public HTTPS address (cookies are marked `Secure` only when it starts with `https://`).
- **Expose only what customers need.** Customers only use `/share/*` and `/api/share/*`. Do not publish `/login`, `/api/auth` or `/api/v1` on the customer-facing hostname (serve staff from an internal address, or block those paths on the public proxy).
- **Per-visitor rate limits.** Set `TRUSTED_PROXY=1` when exactly one proxy sits in front and appends the client address to `X-Forwarded-For`. Without it, every visitor of a share link shares one rate-limit bucket.
- **Containers run as the unprivileged `node` user (uid 1000).** The data folders (`/data/attachments`, `/data/backups`, `/offhost-backups`) must be writable by that user. Docker named volumes handle this; a bind-mounted host folder on Linux needs `chown -R 1000:1000 <folder>`.
- **Protect the backups.** A backup holds password hashes, session data and every attachment. Store `BACKUP_OFFHOST_DIR` somewhere with restricted permissions and treat it like production data.
- **Share links.** A link can be restricted to named emails and/or protected by an access code (shown once to staff, hashed in the database). Staff choose per attachment whether a customer can see it; customers never see internal comments.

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
npm test              # vitest: 113 tests in src/**/*.test.ts, Prisma mocked, no database needed
npx tsc --noEmit      # type check (run `npx next typegen` first if .next/ is from an older build)
npm run lint
npx playwright test   # tests/login.spec.ts — needs a running app + ADMIN_EMAIL/ADMIN_PASSWORD in env
```

See [`docs/known-issues.md`](docs/known-issues.md#test-coverage) for exactly what is and isn't covered.

## Backups & restore

The worker runs a backup daily at `BACKUP_CRON` (default 02:15 UTC):

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_KEEP` | 7 | SQL dumps and attachment archives kept in `BACKUP_DIR` (each) |
| `BACKUP_OFFHOST_KEEP` | 30 | the same, kept in `BACKUP_OFFHOST_DIR` |
| `ATTACHMENT_BACKUP_DAYS` | 7 | the database is dumped every run; the full attachments `tar.gz` only every N days |

File names include the time (`issueflow-2026-12-07T02-15-00Z.sql`), so a manual backup never overwrites the nightly one. `BACKUP_OFFHOST_DIR` is `./offhost-backups` on the host by default; point it at real off-host storage before relying on it.

**Before applying new migrations, always back up first:**

```powershell
docker compose exec worker npm run backup

# copy out
docker compose cp worker:/data/backups ./backups
```

Restore:

```powershell
docker compose stop app worker
Get-Content .\backups\issueflow-YYYY-MM-DDTHH-MM-SSZ.sql -Raw | docker compose exec -T db psql -U issueflow -d issueflow
docker compose cp .\backups\attachments-YYYY-MM-DDTHH-MM-SSZ.tar.gz worker:/tmp/attachments.tar.gz
docker compose exec worker sh -c "mkdir -p /data/attachments && tar -xzf /tmp/attachments.tar.gz -C /data/attachments"
docker compose start app worker
```

Full details: [`docs/features.md#backups`](docs/features.md#backups-reminders-worker).

## Storage

By default Docker keeps the database, attachments and backups in named volumes inside Docker's own disk. To put them on a disk or partition of your choice (so a growing database cannot fill Docker's space), set these in `.env` (the file Compose reads for `${...}`) before `docker compose up`:

| Variable | Container path | Default |
|---|---|---|
| `POSTGRES_DATA_DIR` | `/var/lib/postgresql/data` (db) | named volume `postgres_data` |
| `ATTACHMENTS_DIR` | `/data/attachments` (app and worker) | named volume `attachments` |
| `BACKUPS_DIR` | `/data/backups` (app and worker) | named volume `backups` |
| `OFFHOST_BACKUPS_DIR` | `/offhost-backups` (app and worker) | `./offhost-backups` |

- Use absolute host paths, e.g. `/srv/issueflow/postgres`. The app and worker always mount the same attachment and backup folders.
- **Linux:** the Postgres folder must be owned by uid 999 (`sudo chown -R 999:999 /srv/issueflow/postgres`); the attachment and backup folders by uid 1000, the `node` user (`sudo chown -R 1000:1000 ...`).
- **Windows (Docker Desktop):** put `POSTGRES_DATA_DIR` on a WSL2 path (e.g. `/home/<you>/issueflow/postgres` inside your WSL distro), **not** a `C:\` or other NTFS drive: Postgres on an NTFS bind mount is slow and fails on file permissions. Attachments and backups may live on an NTFS drive.
- **Moving existing data:** stop the stack, back up, copy the volume contents to the new folder (or restore the backup into it), then set the variable and start again. Changing the variable alone starts with an empty folder.
- Logs are rotated: 10 MB × 3 files per service.
- Admins see a banner when the attachment or backup folder has under 15% free space (`GET /api/v1/system/storage` gives the figures).
- Optional `COMPANY_STORAGE_LIMIT_MB` caps the total attachment size per company (unset = unlimited); each file is still limited to 20 MB.

## One-off data scripts

Run inside the worker container after a backup, always with `--dry-run` first:

```powershell
docker compose exec worker npx tsx scripts/move-import-notes.ts --dry-run
docker compose exec worker npx tsx scripts/merge-companies-into-branches.ts mapping.json --dry-run
docker compose exec worker npx tsx scripts/merge-companies-into-branches.ts --title-tags KAYNES --dry-run
```

- `move-import-notes.ts` moves contact/solution/comments that older Excel imports wrote into customer-visible descriptions into an internal comment.
- `merge-companies-into-branches.ts` turns companies such as `K01`, `K09` into branches of one company (`{ "KAYNES": ["K01", "K09"] }`), or `--title-tags` turns `[K-01]` title prefixes into branches. See [`docs/features.md#branches`](docs/features.md#branches).

## Reminders

In-app only (no email/SMS) — see [`docs/features.md#reminders`](docs/features.md#backups-reminders-worker). Runs every `REMINDER_CRON` (default every 15 minutes), notifying the assignee and reporter when a due date is tomorrow, today, or overdue, in the organization's configured timezone (Settings page). Reminders never change status, assignee, or priority — informational only.

## Security

- **Secrets never leave this machine by default.** `.env` is excluded from both git (`.gitignore`) and the Docker build context (`.dockerignore`) — only `.env.example`, which holds placeholders, is tracked or copied into the image. Never commit a real `.env`, and never paste its contents anywhere outside your own `.env` file.
- **Security response headers** are set site-wide in [`next.config.ts`](next.config.ts): a Content-Security-Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Strict-Transport-Security`. See [`docs/known-issues.md`](docs/known-issues.md) for the one documented tradeoff (`'unsafe-inline'` for a handful of inline styles/scripts).
- **Role-based access**: HANDLER has read/write on issues only, VIEWER is read-only on issues, and companies, employees and reports are admin-only, enforced on the pages and the API. See [`docs/permissions.md`](docs/permissions.md).
- **Share links** are capability tokens (32 random bytes, stored only as a SHA-256 hash) that can additionally be restricted to named email recipients, each verified before any content is reachable. See [`docs/features.md#share-links`](docs/features.md#share-links).
- The public, unauthenticated endpoints (`/api/health`, and the three `/api/share/[token]/...` routes) are rate-limited; everything under `/api/v1` requires a signed-in session.

## Repository layout

```
issueflow/                  the Next.js app (this README's folder)
├── docs/                   full documentation — start here for detail
├── prisma/                 schema + migrations
├── scripts/                bootstrap.ts (first admin), backup.ts, set-passwords.ts (legacy role migration),
│                           move-import-notes.ts, merge-companies-into-branches.ts, import-legacy-tracker.ts (one-off data moves)
├── src/
│   ├── app/                routes: (app)/ staff pages, api/, share/ customer pages, login/
│   ├── components/         client ("use client") React components
│   ├── lib/                pure, framework-free logic — validation, permissions, constants
│   ├── server/             business logic — every write wrapped in a Prisma transaction
│   └── worker/             the standalone cron process (index.ts)
└── tests/                  Playwright e2e (login.spec.ts)
```
