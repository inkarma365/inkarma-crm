# Reviewers of the `/health` module (gpt-6.1-terra, reasoning medium) — read-only

Repo `/home/t3code/Desktop/projects/inkarma-crm` (uncommitted working tree). Run
`export PATH=$HOME/.local/node22/bin:$PATH` first. The spec the code implements is
`docs/stato-server/prompts/E-health.md`; read it, `AGENTS.md`, and the «Stato server» section at the
top of `CHANGELOG.md`. The module is: `src/server/health*.ts`, the `health` settings block,
`health_check` table + its migration, the job in `src/server/monitor-worker.ts`, `src/app/health/**`,
`src/app/api/health/**`, `/impostazioni/stato-server`, the login-page link, and their tests
(`git status` lists the files).

**Do not edit any file.** You may run read-only commands, `npx tsc --noEmit`, `npx vitest run
<files>`, and small throwaway scripts in `/tmp`. Do not run Playwright or `npm run build` (another
reviewer works in the same checkout). Do not commit.

Report only real defects you can point to with file:line and a concrete failure scenario (input /
state → wrong result). No style nits, no restating the spec. Rank by severity (critical, important,
minor). For each: what, where, why it fails, a suggested fix in one or two sentences. End with
«nessun altro problema trovato» if that is the case.

## Reviewer 1 — security and correctness of checks and worker

- Public data: can `/health` or `/api/health/status` ever leak raw error strings, IPs, ports
  beyond what the spec allows, settings, user data, or stack traces? Is `/health` really public and
  nothing else became public (`src/lib/public-paths.ts`, `src/proxy.ts`)?
- Admin endpoints/actions: admin-only checks, same-origin, input validation (hosts, ports,
  paths, number limits), «Prova ora» abuse (rate, timeouts, can it be used as a port scanner by a
  non-admin?).
- Checker: timeouts really bound every network operation (connect, TLS, greeting, HTTP body),
  sockets always destroyed, redirects limited and same-host, certificate days computed right,
  concurrency cap, one slow target not blocking the others.
- Status logic: up/degraded/down transitions, consecutive-failure counting, uptime % and bucket
  maths at boundaries (Rome time vs UTC, empty history), incidents start/end.
- Worker: no overlapping rounds, honours `MONITOR_WORKER=off`, alert dedup (down once, recovery
  once, certificate once a day), history cleanup, behaviour when settings change mid-round.
- Migration applies on top of the existing ones; indexes match the queries.

## Reviewer 2 — page, design fidelity, accessibility, tests

- Visual fidelity to the LeadSpark admin area (source, read-only:
  `/home/t3code/Desktop/projects/cold-email-platform-main/cold-email-platform-main/DESIGN_SYSTEM.md`,
  `frontend-react/src/index.css`, `frontend-react/src/pages/admin/HealthView.tsx`, `parts.tsx`):
  compare tokens (colours dark/light, radii, borders, fonts, badge and timeline styles) with what
  the `/health` page uses; list concrete mismatches. Check that the styles are scoped to `/health`
  and do not alter other CRM pages (global CSS, `:root` overrides, font changes).
- Accessibility: status not by colour only, timeline bars with labels, headings order, contrast of
  muted text on the dark theme, focus states, `lang`, the login «health» link (keyboard, name).
- Behaviour: auto-refresh does not stack timers or refresh when the tab is hidden for nothing;
  empty state (no targets configured), single target, all down; mobile width 360 px (no
  horizontal scroll: reason it from the markup/CSS).
- Admin settings UI: validation messages in Italian, add/remove/reorder, «Prova ora» result,
  unsaved changes.
- Tests: does each spec point in E-health.md «Tests» have a test that would fail if the behaviour
  broke? Name missing or tautological tests. Run the unit tests of the module and report results.
