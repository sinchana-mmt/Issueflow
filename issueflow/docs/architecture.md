# Architecture

## Stack

| Layer | Choice | Version (package.json) |
|---|---|---|
| Framework | Next.js, App Router | `16.4.6` |
| UI | React | `19.3.0` |
| Language | TypeScript | `^5` |
| Styling | Tailwind CSS v4 (CSS-first `@theme`, no `tailwind.config.js`) | `4.3.3` |
| Database | PostgreSQL | `17` (Docker image) |
| ORM | Prisma, with the driver adapter (`@prisma/adapter-pg`), not the default engine | `^7.10.1` |
| Auth | better-auth (email+password, no OAuth, no public sign-up) | `^1.7.27` |
| Background jobs | pg-boss (Postgres-backed queue — no Redis) | `^12.39.0` |
| Validation | Zod | `^4.6.7` |
| Forms | react-hook-form + `@hookform/resolvers` | `^7.92.0` |
| Rich text | Tiptap (`@tiptap/*`) + Turndown (HTML → Markdown) + `marked` (Markdown → HTML) | see package.json |
| Sanitization | sanitize-html | `^2.18.2` |
| Spreadsheets | ExcelJS (`.xlsx` export) | `^4.4.0` |
| Icons | lucide-react | `^1.78.0` |
| Test runner (unit) | Vitest | `^3.2.7` |
| Test runner (e2e) | Playwright | `^1.65.1` |


## Request flow

Two very different paths, by design:

### 1. Staff pages (the `(app)` route group)

```
browser → src/proxy.ts (session cookie check) → app/(app)/*/page.tsx (React Server Component)
                                                       │
                                                       ▼
                                          src/server/*.ts  (direct function call — no HTTP, no fetch)
                                                       │
                                                       ▼
                                                  src/lib/prisma.ts → Postgres
```

Pages in `src/app/(app)/` are **server components**. They call functions in `src/server/` directly — e.g. [`issues/page.tsx`](../src/app/(app)/issues/page.tsx) calls `listIssues()` from [`server/issues.ts`](../src/server/issues.ts) in the same process. There is no network hop for the initial render. This is the fast path and is how every list/detail page loads.

Mutations (create, edit, delete, comment, assign…) happen client-side, after the page has rendered, via the small `send()` helper in [`src/lib/ui.ts`](../src/lib/ui.ts), which `fetch()`es the API in point 2 below and then calls `router.refresh()`.

### 2. The API (`/api/v1/*`)

All of it goes through **one** catch-all route: [`src/app/api/v1/[...path]/route.ts`](../src/app/api/v1/%5B...path%5D/route.ts). There are no individual `route.ts` files per resource — instead the file holds a `routes: Route[]` array (method + URL pattern + handler) and a hand-written `match()` function that does the dispatch. ~190 lines total.

```
fetch("/api/v1/issues/123", {method:"PATCH", ...})
        │
        ▼
src/app/api/v1/[...path]/route.ts
  → api() wrapper (src/server/http.ts): requires a session, parses params, catches errors
  → match(method, parts) — walks the routes[] array, first match wins
  → the matched handler calls into src/server/*.ts
  → ok(data) / errorResponse(error) — uniform {success, data|error} envelope
```

Why one route instead of ~35 files: all cross-cutting concerns (auth, JSON parsing, error shape) live in exactly one place ([`src/server/http.ts`](../src/server/http.ts)'s `api()` wrapper), and the full list of endpoints is readable top-to-bottom in one file. The cost: Next's per-route segment config (static/dynamic, revalidation) doesn't apply per-endpoint, and a route-ordering mistake fails silently rather than as a build error — see [`known-issues.md`](known-issues.md).

### 3. Customer share pages (`/share/[token]/...`)

A third, separate path for people with no account at all:

```
browser → src/proxy.ts (explicitly allow-listed, bypasses the login check)
        → app/share/[token]/page.tsx  or  app/share/[token]/issues/[issueId]/page.tsx
        → src/server/share.ts  (resolveShareLink() looks up the SHA-256 hash of the token)
```

Two tiny dedicated POST routes handle customer writes (comment, upload), each independently rate-limited:
[`app/api/share/[token]/issues/[issueId]/comments/route.ts`](../src/app/api/share/%5Btoken%5D/issues/%5BissueId%5D/comments/route.ts) and [`.../attachments/route.ts`](../src/app/api/share/%5Btoken%5D/issues/%5BissueId%5D/attachments/route.ts).

## Middleware (`src/proxy.ts`)

Despite the filename, this is Next's middleware (the file is wired as such in `next.config.ts`'s matcher). It does exactly one thing: reads the better-auth session cookie (`getSessionCookie`, no database call — cheap, runs on every request) and redirects to `/login` if absent, **unless** the path is `/api/auth`, `/api/health`, `/api/share`, `/share`, `/_next`, or `/favicon.ico`. It does not check *roles* — that happens inside `server/*.ts` via `assertCan()`.

## Authorization — two layers

1. **Session → Actor.** [`src/lib/session.ts`](../src/lib/session.ts)'s `getActor()` resolves the better-auth session into an `Actor` (id, name, email, role, active), and rejects inactive users or unrecognized roles at this layer, before any permission check runs.
2. **Actor → allowed?** [`src/lib/permissions.ts`](../src/lib/permissions.ts)'s `can(actor, action)` is a static capability lookup (see [`permissions.md`](permissions.md)), called at the top of nearly every function in `src/server/`, e.g. `assertCan(actor, "issue.assign")` in [`server/assignments.ts`](../src/server/assignments.ts).

Record-level rules — "can *this* handler edit *this* issue" — are a second check on top: `canEditIssue()` and `canChangeStatus()`, also in `permissions.ts`.

## Data layer

- [`src/lib/prisma.ts`](../src/lib/prisma.ts) — single `PrismaClient`, cached on `globalThis` in dev to survive hot-reload, using the `pg` driver adapter rather than Prisma's own query engine binary.
- Every multi-step write in `src/server/*.ts` is wrapped in `prisma.$transaction(...)` — e.g. creating an issue (allocate the next number, insert the row, write an activity log entry, fire notifications) is one transaction in [`server/issues.ts`](../src/server/issues.ts).
- Migrations are plain SQL under `prisma/migrations/`, applied with `prisma migrate deploy` (not `migrate dev` — no shadow database, matches the Docker `migrate` service).

## Background jobs (`src/worker/index.ts`)

A separate Node process (its own Dockerfile command, its own container) running `pg-boss`, which stores its queue state in Postgres (schema `pgboss`) instead of needing Redis. Two scheduled jobs:

| Queue | Cron (env var) | Calls |
|---|---|---|
| `due-reminders` | `REMINDER_CRON` (default `*/15 * * * *`) | `runDueReminders()` in [`server/reminders.ts`](../src/server/reminders.ts) |
| `daily-backup` | `BACKUP_CRON` (default `15 2 * * *`) | `runBackup()` in [`server/backup.ts`](../src/server/backup.ts) |

The worker also runs a bare `http.createServer` on port 8081 for Docker's healthcheck (`/health`). The app container listens on 3000 internally; Compose publishes it on host port **3001**. Nothing in the code hardcodes a port: trusted origins and cookie security derive from `BETTER_AUTH_URL`.

Both the app (`src/instrumentation.ts`) and the worker call `assertProductionSecrets()` ([`lib/startup-checks.ts`](../src/lib/startup-checks.ts)) at startup and refuse to run in production with a short, placeholder or build-time `BETTER_AUTH_SECRET`. Both containers run as the non-root `node` user.

## Environment / config

All runtime env reads go through one module, [`src/lib/env.ts`](../src/lib/env.ts), which throws a clear error for anything required (`DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`) and defaults the rest (backup keep counts, `ATTACHMENT_BACKUP_DAYS`, `COMPANY_STORAGE_LIMIT_MB`, `TRUSTED_PROXY`).

Dates: everything stored is UTC; [`src/lib/timezone.ts`](../src/lib/timezone.ts) converts to and from the organisation timezone (`AppSetting.timezone`) for filters, display, reports and import. Nothing reads `process.env` directly elsewhere, which keeps every default documented in one place.

## Styling

Tailwind v4's CSS-first config: the whole theme (color tokens for both light and dark mode, shadows, the chart palette) is defined in [`src/app/globals.css`](../src/app/globals.css) via `@theme` and a `.dark` class selector — there is no `tailwind.config.js`. Dark mode is applied by toggling a `dark` class on `<html>`, set before first paint by an inline script in [`src/app/layout.tsx`](../src/app/layout.tsx) (reads `localStorage`, falls back to `prefers-color-scheme`) so there's no flash of the wrong theme.
