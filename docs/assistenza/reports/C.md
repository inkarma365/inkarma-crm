# Report of agent C (email, AI, worker)

## Built
- `src/server/tickets/intake.ts`: `processSupportInbox`, `findTicketFor`. Mail from the support INBOX becomes a ticket or a message of an existing one. Claims go through `ticket_mail_link` (insert-on-conflict, stale `in_corso` claims are retaken after 10 min by intake itself). Matching: `[T-n]` tag, References/In-Reply-To (ticket messages and sent ticket drafts), Posta thread; merges are followed; a reply to a ticket closed more than `reopenDays` ago opens a new ticket with `previousTicketId`. Ignored: invalid/own/automated/blocked senders, bulk, spam score; for new tickets also Posta categories spam/phishing/newsletter/promozione/notifica and "email intake off".
- `src/server/tickets/replies.ts`: one open draft per ticket (`openReplyDraft`), `sendTicketReply` (approves via Posta, records the staff message, assigns, applies status), `cancelTicketReply`, `retryTicketReply`, `ticketReplyStatus`, `reconcileTicketDrafts`, footer helpers.
- `src/server/tickets/ai.ts`: `triageTicket`, `runTicketAiTick`, `requeueSkippedTickets`, `retriageTicket`, `generateTicketDraft`, `similarTickets`, automatic draft after triage (once, never approved).
- `src/server/tickets/worker.ts`: `runTicketTick` (20 s: intake, reconcile, AI, notices), `runTicketMaintenance` (5 min: SLA once, auto-resolve, auto-close, purge of unconfirmed > 48 h, rate/PoW purge), `sendPendingNotices`, `startTicketWorker`.
- `src/server/ai/prompts/ticket-triage.ts`, `ticket-draft.ts`; additive `fake-llm.ts` branch; `src/instrumentation.ts` starts the worker (`TICKET_WORKER=off` disables).
- Tests: `tests/unit/tickets-{intake,replies,ai,worker}.test.ts` plus helper `tests/unit/tickets-mail-kit.ts`.

## Results
- tsc: no errors in my files. eslint: clean.
- My four files: 26 + 12 + 20 + 15 tests pass.
- Full `npx vitest run`: 2516 pass, 3 fail, none mine: `signature.test.ts` (oversized PNG timing), `tickets-sha256.test.ts` (speed threshold, flaky under load), `tickets-attachments-route.test.ts` (B's in-progress route).

## Notes for others
- D: use `ticketReplyStatus`, `findOpenReplyDraft`, `stripReplyFooter`; the stored staff message body has the footer stripped.
- Posta does not persist `Auto-Submitted`, so automation is detected by address, `isBulk`, spam score and category only.
- Posta's `DRAFT_MESSAGES_MAX = 6` caps the history the draft model sees (fewer than the 8 asked).
- Without `intakeSince` intake only links replies (14-day window) and never creates tickets.
- Cancelling a reply reverts the status best effort (only if still the one the reply set); an assignment made by sending stays.
- The "resolved" email is held while a `programmata` draft of the ticket exists.
- Automatic drafts are created blank and get the footer when written; sending refuses a footer-only body.
- Notice failures: "automatico" is dropped, "non_pronto" retried without counting, "limite" retried up to 1 day, "casella"/"errore" 3 attempts.
- No changes requested in files I don't own.
