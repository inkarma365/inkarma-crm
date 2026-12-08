# Rules shared by every agent of the «Posta» module

- Repo: `/home/t3code/Desktop/projects/inkarma-crm`. In every shell first run
  `export PATH=$HOME/.local/node22/bin:$PATH` (system node 18 does not work).
- Read completely before editing: `AGENTS.md`, `docs/posta/DESIGN.md` (the contract), `docs/posta/UX.md`
  (UI agents: also open `docs/posta/mockup.html`), the top of `CHANGELOG.md`, and the reports of the
  agents before you in `docs/posta/reports/` (what they built: names, signatures, decisions).
- Stack: Next.js 16 App Router (**read `node_modules/next/dist/docs/` for anything you are unsure
  of**: `params`/`searchParams` are Promises, route handlers, `proxy.ts` instead of middleware),
  React 19, Drizzle on `node:sqlite` (sync `.get/.all/.run`, `bigint` for some aggregates → `Number()`),
  zod 4 from `@/lib/zod-it`, Tailwind 4 + shadcn/ui (`src/components/ui`), lucide icons, vitest.
  Rome day keys `YYYY-MM-DD` (`src/domain/rome-time.ts`). Look at an existing module that does the
  same kind of thing before inventing a pattern (server actions: `src/app/(app)/impostazioni/stato-server/actions.ts`;
  errors: `UserError` + `userMessage` in `src/server/errors.ts`; secrets: `src/domain/crypto.ts`,
  `getSecretsKey`; worker: `src/server/monitor-worker.ts`; tests: `tests/helpers/db.ts` `createTestDb`,
  `tests/helpers/*` `testDeps`).
- UI and user-facing errors in Italian (plain words, «tu» form towards the CRM user as the rest of the
  CRM does; emails to customers use «Lei»); code comments in English. Never show raw server errors,
  passwords or stack traces to the user.
- The repo is public: no secrets, passwords, real mailboxes, server hosts or personal addresses in code,
  tests, fixtures or docs. Examples: `info@example.com`, `imap.example.com`.
- No native modules. New npm packages only with an exact version published at least 14 days ago
  (`npm view <pkg> time`), and only the ones DESIGN lists unless your prompt allows more.
- **Several agents work at the same time in this checkout.** Edit **only** the files your prompt gives
  you. If you need a change in a file you don't own, don't make it: describe it precisely in your
  report. `npx tsc --noEmit` may show errors in other agents' files while they work: judge only yours
  (`npx tsc --noEmit 2>&1 | grep -E "<your paths>"`).
- Do not run `npm run build`, `next build`, `next dev`, `next start` or Playwright (the e2e server wipes
  data and would collide with the others); the coordinator runs them. Do not commit. Do not start
  subagents. Do not touch `CHANGELOG.md` or `src/domain/news.ts` (the coordinator writes them).
- Tests never touch the network: use the fake ports (`ImapPort`, `SmtpPort`, `LlmPort`) and injected
  `fetch`/DNS.
- Done = your files compile, `npx eslint <your files>` is clean, your vitest files pass
  (`npx vitest run <files>`), and the whole unit suite still passes (`npx vitest run`).
- Final step: write your report to `docs/posta/reports/<letter>.md` (English, concise): files
  added/changed, exported functions with signatures other agents use, decisions DESIGN did not cover,
  requested changes in files you don't own, anything unfinished or known-weak. Your last message is a
  short summary of the same.
- **Another human-driven session is building Google Calendar sync in this same checkout right now**
  (`src/server/google-calendar/**`, `src/domain/google-event.ts`, `src/server/events.ts`,
  `src/server/deps.ts`, profile pages, `drizzle/20261208111611_google_calendar`, their tests). Never
  edit, revert or «fix» those files, and never regenerate or delete migrations. In files both modules
  touch (`src/db/schema.ts`, `src/server/monitor-worker.ts`, `src/instrumentation.ts`, settings files,
  `src/lib/deploy-env.ts`, `.env.example`, nav, layouts) make small additive edits and **re-read the
  file right before editing** (it may have changed). If unrelated tests fail because of their
  in-progress work, say so in your report and move on.
