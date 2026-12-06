# Agent E — server health page `/health` (Sonnet 5.5, effort medium)

Repo `/home/t3code/Desktop/projects/inkarma-crm`. In every shell first run
`export PATH=$HOME/.local/node22/bin:$PATH` (system node 18 does not work). Read `AGENTS.md`, the
top of `CHANGELOG.md`, and how the existing site monitor works before designing anything:
`src/server/uptime.ts` (checks, SSRF guard, history, alerts), `src/server/monitor-worker.ts`,
`src/server/notify.ts`, `src/server/settings.ts` + `src/domain/defaults.ts` +
`src/domain/settings-validation.ts` (settings pattern), `src/lib/public-paths.ts` +
`src/proxy.ts` (public routes), `src/server/email/` (email layout), `src/app/(auth)/login/page.tsx`.
Stack: Next.js 16 App Router (`params` are Promises), React 19, Drizzle on node:sqlite (sync),
zod 4 from `@/lib/zod-it`, Tailwind 4 + shadcn/ui, vitest, Playwright. UI Italian, code comments
English.

**The repository is public: no hostnames, IPs, ports of our servers, users or secrets in code,
tests, migrations, seeds or docs.** Servers are configured at runtime by an admin; tests use
`example.com`/`127.0.0.1` fixtures.

## Goal

A public page `/health` with the health of inKarma's servers (initially four: two mail servers,
the cloud and the hosting server — the coordinator enters them through the admin UI, you don't
hard-code them), plus a small
«health» link under the login form.

## Spec

1. **Configuration** — new settings block `health` (deep-merged default `{ targets: [],
   checkEveryMinutes: 2, downAfterFailures: 2, alertUserIds: [], alertOnRecovery: true }`), validated with zod, edited in a new admin page
   **Impostazioni › Stato server** (`/impostazioni/stato-server`, add it to `settings-nav.tsx`).
   A target: `{ id, label (shown publicly, e.g. «Posta»), host, checks: Check[] }`, and
   `Check` is one of:
   - `{ kind: "https", path: "/" , expectStatus?: number }` — GET with timeout 10 s, follows ≤3
     redirects, records status code, latency, TLS certificate days left;
   - `{ kind: "tcp", port, tls: boolean, label }` — connect (and TLS handshake when `tls`), e.g.
     SMTPS 465, IMAPS 993, SSH 22; for SMTP/IMAP read the greeting line and require `220`/`* OK`;
   - `{ kind: "dns" }` — resolves A/AAAA.
   Max 20 targets, 8 checks each. Admin form: add/edit/remove/reorder targets and checks, «Prova ora»
   (runs the checks once and shows the raw result to the admin).
2. **Storage** — table `health_check` (`id, targetId, checkKey, at, ok, latencyMs, detail` where
   `detail` is the admin-only error/status text, `certDaysLeft`), indexes on `(targetId, checkKey,
   at)`; history kept 30 days (daily cleanup in the worker). Migration generated with
   `npx drizzle-kit generate --name stato_server` after the schema change (never edit earlier
   migrations). Current state per target derived from the latest rows.
3. **Checker** `src/server/health.ts` — pure-ish functions with injected `Deps` (`now`) and an
   injectable network layer so tests never touch the network. A target is **up** when all checks
   pass, **degraded** when some fail or a certificate expires in < 14 days, **down** when all
   checks fail for `downAfterFailures` consecutive rounds. No SSRF restrictions needed for admin
   targets, but reject hosts that are not a hostname or IP literal, and never follow redirects to
   other hosts than the target's. Run all targets concurrently with a cap of 5 and each check with
   its own timeout; one slow server must not delay the others.
4. **Worker** — add a job to `monitor-worker.ts` every `checkEveryMinutes` (respect the existing
   `MONITOR_WORKER=off` switch and the build/e2e guard). Alerts to the team via the existing
   notify + email layout, like the site monitor: down after N failures, recovery if enabled,
   certificate < 14 days once a day. In-memory guard against overlapping rounds (`globalThis`).
5. **Public page `/health`** (`src/app/health/page.tsx`, add `/health` to the public paths): **no
   login, public data** (the owner's decision). Title «Stato dei servizi inKarma», overall banner
   («Tutti i servizi funzionano» / «Alcuni servizi hanno problemi» / «Disservizio in corso»), one
   card per target with label, host name, status badge (accessible text, not colour only), each
   check's label («Web», «SMTP», «IMAP»…) with ok/ko and latency, certificate days left, uptime %
   last 24 h and 7 days, a timeline of the last 24 h (15-min buckets, each bar with tooltip and
   `aria-label`), «Ultimo controllo alle 10:42», and the incidents of the last 7 days (down/
   degraded periods with start, end, duration). Raw error strings (`detail`) and resolved IPs stay
   admin-only (shown in a details section only to a logged-in admin), because they can leak
   internals. Server-rendered, `export const dynamic = "force-dynamic"`, mobile-first,
   auto-refresh every 60 s (client `router.refresh()`), `noindex` meta. Also
   `GET /api/health/status` (public JSON with the same public data, `Cache-Control: no-store`),
   distinct from the existing `/api/healthz` liveness route, which must not change.

   **Look and feel: the same graphics as the LeadSpark admin area** (owner's request). LeadSpark's
   source is on this machine, read-only for you:
   `/home/t3code/Desktop/projects/cold-email-platform-main/cold-email-platform-main/` —
   `DESIGN_SYSTEM.md` (colours §3.1 dark default and §3.2 light, typography §4, structural vars §5,
   cards §8, badges and dots §9, tables §11), `frontend-react/src/index.css` (the real tokens),
   `frontend-react/src/pages/admin/HealthView.tsx` (its health page: service list, status timeline
   bars, incidents), `parts.tsx` and `index.tsx` (admin page shell, headers, cards, KPI tiles).
   Reproduce that look on `/health` only: port the needed tokens as CSS variables **scoped** to the
   page (e.g. a `.ls-admin` wrapper or `data-theme-scope` in a page-local CSS module), dark theme by
   default with light theme following `prefers-color-scheme` like LeadSpark, same fonts (load them
   with `next/font` if LeadSpark uses Google fonts), same radii, borders, badge colours, timeline
   bar style and spacing. Do not restyle the rest of the CRM and do not copy LeadSpark's logo or
   name: header shows «inKarma» and «Stato dei servizi». Never edit the LeadSpark repository.
6. **Login** — under the login form a small, muted link «health» → `/health` (text-xs, keeps the
   form layout and the a11y/e2e specs working).
7. **Tests** — unit: settings validation, status derivation (up/degraded/down, consecutive
   failures, cert threshold), checker with fake network (https ok/5xx/timeout/redirect to another
   host refused, tcp greeting ok/bad, tls), uptime % and buckets, worker non-overlap, alerts sent
   once, public data never contains `detail` or IPs (assert on the serialized JSON). e2e
   (`tests/e2e/health.spec.ts`): login page shows the «health» link and it opens `/health` without
   a session; admin adds a target on `127.0.0.1` with a tcp check on the e2e server port and «Prova
   ora» reports it ok. The e2e server runs with `MONITOR_WORKER=off`.
8. **Docs** — CHANGELOG section (top of «Non ancora pubblicato») with tables, settings, worker,
   traps; a new release item in `src/domain/news.ts` (plain Italian, admin part `adminOnly`).

## Verify (all must pass before you finish)

`npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`, and e2e:
`export PATH=$HOME/.local/node22/bin:$PATH LD_LIBRARY_PATH=$HOME/.local/pw-libs/root/usr/lib/x86_64-linux-gnu && npx playwright test --project=desktop`
(only the desktop project can run on this machine). Do not commit. Do not start subagents.
Final report in English: files, migration name, settings keys, how to add the four servers, test
results with counts.
