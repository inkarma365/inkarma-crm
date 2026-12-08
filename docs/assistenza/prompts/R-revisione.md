# Review of the «Assistenza» (tickets) module — read-only

Repo `/home/t3code/Desktop/projects/inkarma-crm` (uncommitted working tree that also contains other,
unrelated in-progress work: quotes/preventivo, i18n, Posta… — review only the ticket module). Run
`export PATH=$HOME/.local/node22/bin:$PATH` first.

Read: `AGENTS.md`, `docs/assistenza/DESIGN.md` (the contract), the agents' reports in
`docs/assistenza/reports/` (A–E), then the code:

- `src/domain/tickets/**`, `src/lib/sha256.ts`
- `src/server/tickets/**` (core, staff, staff-reply, public, antibot, uploads, files, emails, intake,
  replies, ai, worker)
- `src/server/ai/prompts/ticket-*.ts`, the ticket branch in `src/server/ai/fake-llm.ts`
- `src/app/tickets/**`, `src/components/tickets/**`, `src/app/(app)/assistenza/**`,
  `src/app/(app)/impostazioni/assistenza/**`, `src/app/api/assistenza/**`
- the ticket tables in `src/db/schema.ts` and `drizzle/20261208123009_assistenza/migration.sql`
- the ticket-related edits in `src/lib/public-paths.ts`, `src/proxy.ts`, `next.config.ts`,
  `src/app/robots.ts`, `src/app/layout.tsx`, `src/server/settings.ts`, `src/domain/defaults.ts`,
  `src/domain/settings-validation.ts`, `src/instrumentation.ts`, `src/server/mail/send/compose.ts`,
  `src/server/mail/send/smtp.ts`, nav/layout/today/customer page/search integrations
- tests `tests/unit/tickets-*.test.ts`, `tests/e2e/tickets.spec.ts`

**Do not edit any file.** You may run read-only commands, `npx tsc --noEmit`, `npx eslint`,
`npx vitest run <files>` and throwaway scripts under your own temp dir. Do not run Playwright,
`npm run build`, `next dev`/`start`, and do not commit.

## What to deliver (in Italian, in your final message)

### 1. Difetti

Only real defects you can point to with `file:line` and a concrete failure scenario (input/state →
wrong result). Rank: critico, importante, minore. For each: cosa, dove, perché fallisce, correzione
proposta in una o due frasi. Look especially at:

- **Security of the public side**: can anyone without the token read or write a ticket? Token
  handling and validation; what the portal view exposes (notes, drafts, staff data, other tickets,
  internal events); server actions re-validating input; open redirects; XSS in customer text
  (rendering, linkify, emails HTML); path traversal / content sniffing in uploads; the attachments
  route headers; CSRF on public actions.
- **Anti-bot**: try to bypass it — PoW replay, signature forgery/timing, bits downgrade, iat/exp
  checks, the 3 s rule, single use across two processes, rate limits (race between count and insert,
  IP spoofing via headers, unknown IP), honeypot, silent drops leaking information (enumeration of
  emails/tickets via different answers or timing), using the form or recovery to email-bomb a third
  party, DNS check abuse, oversized bodies (proxy cap, server-action limits, upload limits).
- **Staff access**: every staff function/route/action checks session + access to the support mailbox;
  ids from the client (ticket, draft, job, customer, assignee, canned, block) re-verified; operators vs
  admins; bulk actions across tickets.
- **The iron rule**: can any path send an email to a customer without a human approving it (AI auto
  draft, reconciliation, worker, retries)? Can transactional emails loop with autoresponders?
- **Email intake**: matching correctness (tag, References, thread), spoofed tag from another sender,
  merged chains, idempotency (two processes, re-downloaded Message-ID, stale claims), ignored
  categories, `intakeSince`.
- **State machine and SLA**: wrong transitions, timestamps, pause/unpause math, business hours,
  holidays, DST, auto-resolve/close timing, reopen vs new ticket, notices (ack/resolved) sent twice or
  never, retries.
- **AI**: prompt injection paths (what can customer text make the model do, what reaches the customer
  unreviewed), locked fields, budget and `aiEnabled=false`, output validation.
- **Concurrency/data**: transactions, unique indexes, migration correctness (FTS triggers vs
  updates/deletes, FK actions), merge moving messages/files, purge of unconfirmed tickets.
- **noindex**: is every response really noindex (headers order with `/s/` and `/firma/`, API routes,
  static files, robots.txt reachable without session)?
- **Conflicts**: mismatched contracts between agents, duplicated logic that disagrees, dead code.

### 2. Miglioramenti consigliati

Up to 10 concrete improvements (security, robustness, UX, product) worth doing, each with the expected
benefit and a rough cost (piccolo/medio/grande). No generic advice.

End with «nessun altro problema trovato» if that is the case.
