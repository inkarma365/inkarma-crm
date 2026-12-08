# Rules shared by every agent of the «Assistenza» (tickets) module

- Repo: `/home/t3code/Desktop/projects/inkarma-crm`. In every shell first run
  `export PATH=$HOME/.local/node22/bin:$PATH` (system node 18 does not work).
- Read completely before editing: `AGENTS.md`, `docs/assistenza/DESIGN.md` (**the contract** — follow it
  exactly; where it is silent, choose the simplest safe option and document it in your report), the top
  of `CHANGELOG.md`, and the reports of the agents before you in `docs/assistenza/reports/`.
  The module reuses the «Posta» module heavily: skim `docs/posta/DESIGN.md` and read the code you call
  (`src/server/mail/**`, `src/server/ai/**`, `src/domain/mail/**`) instead of guessing signatures.
- Stack: Next.js 16 App Router (**read `node_modules/next/dist/docs/` for anything you are unsure
  of**: `params`/`searchParams` are Promises, route handlers, `proxy.ts` instead of middleware,
  server actions + `useActionState`), React 19, Drizzle on `node:sqlite` (sync `.get/.all/.run`,
  `db.transaction((tx) => …)` is synchronous, `bigint` aggregates → `Number()`), zod 4 from
  `@/lib/zod-it`, Tailwind 4 + shadcn/ui (`src/components/ui`), lucide icons, vitest.
  Rome time helpers in `src/domain/rome-time.ts`.
- Look at an existing module doing the same kind of thing before inventing a pattern: server actions
  `src/app/(app)/posta/actions.ts`, `src/app/t/[token]/actions.ts` (public action with a rate limit);
  errors `UserError` + `userMessage` in `src/server/errors.ts`; HMAC cookies/keys
  `src/server/google-calendar/oauth-state.ts`; worker `src/server/ai/triage-worker.ts`,
  `src/server/mail/sync-worker.ts`; public pages `src/app/s/[token]/**`, `src/components/public/shell.tsx`;
  tests `tests/helpers/db.ts` (`createTestDb`), `tests/helpers/deps.ts`, existing `tests/unit/mail-*.test.ts`
  and `tests/unit/ai-*.test.ts` (fake LLM, fake SMTP/outbox).
- UI text in Italian. Towards CRM users: «tu», plain words, like the rest of the CRM. Towards customers
  (public pages and emails): **«Lei»**. Code comments in English. Never show raw server errors, stack
  traces, tokens or other customers' data.
- The repo is public: no secrets, real mailboxes, hosts or personal addresses in code, tests, fixtures
  or docs. Examples: `cliente@example.com`, `supporto@example.com`.
- **No new npm dependencies.** No native modules.
- **Several agents work at the same time in this checkout, and the tree contains other uncommitted work
  (Posta, Google Calendar, logo…) that is not yours.** Edit **only** the files your prompt gives you;
  for shared files (`src/db/schema.ts`, settings files, nav, layouts, `src/instrumentation.ts`,
  `src/lib/public-paths.ts`, `next.config.ts`, `.env.example`, `src/lib/deploy-env.ts`) make small
  additive edits and **re-read the file right before editing**. If you need a change in a file you
  don't own, don't make it: describe it precisely in your report. Never revert, reformat or «fix»
  other people's files; never regenerate or delete existing migrations. `npx tsc --noEmit` may show
  errors in other agents' files while they work: judge only yours
  (`npx tsc --noEmit 2>&1 | grep -E "<your paths>"`).
- Do not run `npm run build`, `next build`, `next dev`, `next start` or Playwright unless your prompt
  says so. Do not commit. Do not start subagents. Do not touch `CHANGELOG.md` or `src/domain/news.ts`
  unless your prompt says so.
- Tests never touch the network: fake SMTP (`MAIL_TRANSPORT=outbox` / the `SmtpPort` fake), fake LLM,
  injected DNS resolver, injected `now`.
- Security is a first-class requirement (DESIGN «Sicurezza»): every staff entry point checks session +
  access to the support mailbox; every public entry point re-validates the token and applies its rate
  limit; customer text is always rendered as text.
- Done = your files compile, `npx eslint <your files>` is clean, your vitest files pass
  (`npx vitest run <files>`), and the whole unit suite still passes (`npx vitest run`) — if unrelated
  tests fail because of others' in-progress work, say which in your report.
- Final step: write your report to `docs/assistenza/reports/<letter>.md` (English, concise): files
  added/changed, exported functions with signatures other agents use, decisions DESIGN did not cover,
  requested changes in files you don't own, anything unfinished or known-weak. Your last message is a
  short summary of the same.
