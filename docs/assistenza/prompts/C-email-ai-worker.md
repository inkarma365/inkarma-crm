# Agent C — email intake, staff replies, AI, worker

Read `docs/assistenza/prompts/_comune.md` and `docs/assistenza/reports/A.md` first. You run in parallel
with B (public pages, anti-bot, customer emails — you call its `sendAckEmail`/`sendResolvedEmail` from
`src/server/tickets/emails.ts`, signatures in `docs/assistenza/prompts/B-pubblico-antibot.md`; if B's
file is not there yet when you need it, code against that signature and test with a `vi.mock`) and D
(staff desk UI — it calls your reply/AI functions below; their signatures are the contract).

## You own

- `src/server/tickets/intake.ts`, `src/server/tickets/replies.ts`, `src/server/tickets/ai.ts`,
  `src/server/tickets/worker.ts` (new)
- `src/server/ai/prompts/ticket-triage.ts`, `src/server/ai/prompts/ticket-draft.ts` (new)
- **additive** changes in `src/server/ai/draft-generate.ts` / `src/server/ai/prompts/draft.ts` only if
  the draft engine cannot take a ticket conversation (keep Posta behaviour and tests identical)
- `src/instrumentation.ts` (start the worker, `TICKET_WORKER=off`), re-read before editing
- `tests/unit/tickets-intake.test.ts`, `tests/unit/tickets-replies.test.ts`,
  `tests/unit/tickets-ai.test.ts`, `tests/unit/tickets-worker.test.ts`

## What to build

1. **intake.ts** (DESIGN «Ingresso via email»): `processSupportInbox(db, deps, opts?): Promise<number>`
   — claim via `ticket_mail_link`, Message-ID dedupe, `matchTicket` (A) with candidates you fetch
   (tag → ticket by number; References/In-Reply-To → `mail_draft.sentMessageId` of drafts with
   `ticketId` and `ticket_message.emailMessageId`; Posta `threadId` of linked messages), foreign
   sender flag, `addCustomerMessage` (A) or `createTicket` (A, channel email, status `nuovo`) or
   `ignorato` with reason. Read how the sync stores headers (`Auto-Submitted`, `isBulk`, `spamScore`,
   category) in `src/server/mail/sync.ts` / `src/domain/mail/heuristics.ts`; if `Auto-Submitted` is not
   persisted anywhere, use the available signals (`isBulk`, `category = notifica`, automated address) and
   say so in your report — do NOT change the sync. Stale `in_corso` claims (> 10 min) are retaken.
   Pushes via `notifyTicket` after commit.
2. **replies.ts** (DESIGN «Risposte dello staff») — contract for D:
   ```ts
   function openReplyDraft(db, user: MailUser, ticketId: string, opts?): DraftView   // get or create the one open draft
   function assertTicketDraft(db, user: MailUser, ticketId: string, draftId: string): DraftRow // 404 unless it belongs to the ticket and the support mailbox
   function sendTicketReply(db, user: MailUser, input: { ticketId: string; draftId: string; version: number; after: "attesa" | "lavorazione" | "risolto" }, opts?): { draft: DraftView; ticket: TicketRow }
   function cancelTicketReply(db, user, ticketId, draftId, opts?): DraftView   // wraps Posta cancelSend after assertTicketDraft
   function retryTicketReply(db, user, ticketId, draftId, opts?): DraftView    // wraps Posta retrySend
   function reconcileTicketDrafts(db, now: Date): number                       // worker
   function ticketReplyStatus(...)                                             // helper for D's timeline (draft status → label), optional
   ```
   Use Posta's `createDraft`/`updateDraft`/`approveDraft`/`cancelSend`/`retrySend` (read
   `src/server/mail/drafts.ts`); set `mail_draft.ticketId` (column added by A) right after creating.
   The fixed footer with the portal link (DESIGN) uses B's `portalUrl` or `publicBaseUrl()` + token.
   The status after sending, assignment to the replier when unassigned, the `ticket_message` row
   (idempotent on `mailDraftId`), `lastStaffAt`/`firstResponseAt` only when the draft is `inviata`
   (reconciliation), events.
3. **ai.ts** (DESIGN «Intelligenza»): `runTicketAiTick(db, deps): Promise<number>` (queue claim
   `da_fare → in_corso`, concurrency 2, retries/backoff like `src/server/ai/triage.ts`, budget and
   `aiEnabled` checks, requeue skipped when the assistant is available again), `triageTicket`,
   effects through A's `setPriority`/`setCategory`/`setStatus` with actor `ai` (respect `*Locked`),
   `blocking` ⇒ priority ≥ 2, spam ≥ 0.9 → `spam`, urgent push; auto draft (one per ticket,
   `aiDraftedAt`); and for D:
   ```ts
   function generateTicketDraft(db, user: MailUser, ticketId: string, input: { instructions?: string; tone?: DraftTone }, deps?): Promise<DraftView>
   function retriageTicket(db, user: MailUser, ticketId: string): void   // aiStatus back to da_fare
   function similarTickets(db, ticketId: string, limit = 3): { id; number; subject; status; resolvedAt }[]  // FTS (A's ftsQuery)
   ```
   Prompts in `src/server/ai/prompts/ticket-*.ts`, customer text delimited as untrusted data; JSON schema
   structured output validated with zod; `ai_run` rows with the support `accountId`. Reuse the Posta
   draft engine (KB first with cache_control, skills, base instructions, tone, signature added by CRM);
   if it needs a conversation input, extend it additively. Fake LLM in tests (`src/server/ai/fake-llm.ts`
   — extend its deterministic answers for the two new request kinds if needed, additively).
4. **worker.ts** (DESIGN «Worker»): `startTicketWorker(getDb): () => void` with the 20 s / 5 min loops,
   warm-up 30 s, `unref()`, `globalThis` guard against double start, nothing when `ticketConfig(db).ready`
   is false; pieces exported for tests: `runTicketTick(db, deps)`, `runTicketMaintenance(db, deps)`
   (SLA warnings/breaches with `slaWarnedAt`/`slaBreachedAt`; auto-resolve after `autoResolveDays` in
   `in_attesa_cliente` measured from `waitingSince`; auto-close after `autoCloseDays` from `resolvedAt`;
   purge unconfirmed > 48 h with A's `deleteTicketUploads`; purge `ticket_rate` > 2 days and expired
   `ticket_pow_used`), and `sendPendingNotices(db, deps)` (ack/resolved emails via B with
   `ackSentAt`/`resolvedNoticeAt`/`noticeAttempts`, max 3 attempts, `emailAck` off → set `ackSentAt`
   without sending). Wire into `src/instrumentation.ts` next to the mail worker (`TICKET_WORKER !== "off"`,
   not during the production build).

## Tests

Intake: new ticket; reply by tag; reply by References to a sent ticket draft; reply by thread; foreign
sender; reply to merged ticket goes to the target; reopen; closed > reopenDays → new ticket with
`previousTicketId`; ignored: bulk, automated address, own mailbox, blocked, Posta category
spam/newsletter/notifica, older than `intakeSince`, not INBOX; two passes and two "processes" create one
ticket; same Message-ID re-downloaded → no duplicate. Replies: one open draft; `sendTicketReply` →
`programmata` with approval, message row, status after; cancel → hidden from timeline; reconciliation
sets `firstResponseAt` only when `inviata`; draft of another ticket → 404; operator without access →
refused. AI: effects, locked fields untouched, blocking ⇒ ≥ Alta, spam, budget exceeded → saltato,
mailbox `aiEnabled=false` → nothing sent to the LLM, auto draft once and never sent (worker cannot
approve). Worker: SLA warnings once, auto-resolve/close, purges, notices with retries.

Report: `docs/assistenza/reports/C.md`.
