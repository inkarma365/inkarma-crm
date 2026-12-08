# Review of the «Posta» module — read-only

Repo `/home/t3code/Desktop/projects/inkarma-crm` (uncommitted working tree; `git status` lists the
module's files). Run `export PATH=$HOME/.local/node22/bin:$PATH` first.

Read: `AGENTS.md`, `docs/posta/DESIGN.md` (the contract), `docs/posta/UX.md`, the agents' reports in
`docs/posta/reports/`, then the code: `src/domain/mail/**`, `src/server/mail/**`, `src/server/ai/**`,
`src/app/api/posta/**`, `src/app/(app)/posta/**`, `src/components/mail/**`, the new tables and the
migration in `drizzle/`, the edits to `src/instrumentation.ts`, `src/server/monitor-worker.ts`,
`src/app/(app)/layout.tsx`, the nav, settings blocks, env checks, and the tests.

**Do not edit any file.** You may run read-only commands, `npx tsc --noEmit`, `npx eslint`,
`npx vitest run <files>` and throwaway scripts under `/tmp`. Do not run Playwright, `npm run build`,
`next dev`/`start`, and do not commit.

## What to deliver

Two parts, in Italian, in your final message (the coordinator turns them into fixes):

### 1. Difetti e conflitti

Only real defects you can point to with `file:line` and a concrete failure scenario (input/state →
wrong result). Rank: critico, importante, minore. For each: cosa, dove, perché fallisce, correzione
proposta in una o due frasi. Look especially at:

- **The iron rule:** can any path send an email without a human approval (worker claims, retries,
  `in_invio` recovery, edits after approval, stale versions, two processes during `pm2 reload`,
  the mailto unsubscribe exception, AI code writing statuses it must not)?
- **Security:** account access checks on every route and server action (ids from the client, bulk
  ids across accounts, SSE filtering, attachments, `.eml`); password handling (encryption, never to
  the client, never in logs or `syncState.error`); HTML sanitizer and iframe sandbox/CSP (try to break
  them); SSRF guard of one-click unsubscribe (DNS rebinding, IPv6, redirects); upload and skill-zip
  path safety; prompt injection paths (what can an email make the model do, and what reaches the
  user unreviewed); fake transports reachable in production.
- **Concurrency and data:** IMAP sync idempotency (UID validity, QRESYNC/VANISHED fallback, lease),
  thread assignment, FTS triggers vs updates/deletes, migration applies on existing DBs, memory under
  pm2's 400 MB limit (anything loading whole messages or attachments), long-lived IMAP/IDLE
  connections leaking or reconnect storms, timers that keep the process alive or duplicate after HMR.
- **Conflicts between agents:** mismatched signatures/shapes between B/C/D and the UI, duplicated
  logic that disagrees (two places deciding the same thing differently), dead stubs still throwing
  «not implemented», files edited by two agents.
- **Correctness vs DESIGN/UX:** views' definitions, counts, budget, auto-draft rules, notifications
  thresholds, unsubscribe method choice and spam refusal, rules order.

### 2. Miglioramenti consigliati

Up to 12 concrete improvements (product, UX, performance, robustness) worth doing next, each with
the expected benefit and a rough cost (piccolo/medio/grande). Prefer things that make the daily use
of 10+ mailboxes faster or safer. No generic advice.

End with «nessun altro problema trovato» if that is the case.

## Context added by the coordinator

- Other sessions are editing this same checkout right now (projects/categories unification, tickets,
  Google Calendar, favourite links, quote tracking). Review only the «Posta» module and the shared
  files where it touches them (`src/db/schema.ts` mail tables, `src/instrumentation.ts`, nav items and
  bottom bar, `next.config.ts` body limit, `playwright.config.ts`). Type errors or failing tests in
  `src/domain/tickets/**`, `src/server/email/**` or project/category files are not ours: ignore them.
- After the agents' reports the coordinator added: `requeueSkipped` and late category-rule actions in
  `src/server/ai/triage*.ts`; the exact `fromAddress` rule condition; the «Bozze e programmate» view
  (`src/app/(app)/posta/bozze/**`, `OWN_DRAFTS` in `queries.ts`) and the purge of abandoned empty
  drafts in `drafts-worker.ts`; `tests/e2e/posta.spec.ts` (7 tests, all passing on desktop).
- Known and accepted: the real imapflow adapter has never run against a live server; «Salva nei
  File» is missing; per-note «verificato» checks are client-only.
