# Agent D — drafts lifecycle, approval and sending, unsubscribe, rules

Read `docs/posta/prompts/_comune.md` first and follow it, then `docs/posta/reports/A.md`. You work at
the same time as B (sync/reading) and C (AI). Implement DESIGN «Bozze e invii» (the iron rule),
«Composizione», «Flusso» (approval/sending part), «Iscrizioni» and «Regole» (server side).

## You own

- `src/server/mail/drafts.ts`, `drafts-worker.ts`, `send/**` (fill A's `smtp.ts` stub; add
  `compose.ts` for the MIME), `unsubscribe.ts`, `unsubscribe-http.ts`, `subscriptions.ts`,
  `rules-service.ts`, `uploads.ts`
- `src/app/api/posta/bozze/[id]/allegati/**` (upload/delete route)
- `tests/unit/mail-drafts*.test.ts`, `mail-send*.test.ts`, `mail-unsubscribe*.test.ts`,
  `mail-rules*.test.ts`, `mail-uploads*.test.ts`

Not yours: `src/server/mail/imap/**`, `sync*`, `actions.ts`, `queries.ts`, `subscriptions-stats.ts`
(B), `src/server/ai/**` (C), `src/domain/mail/**` (A — ask in the report), UI files.
You use B's `openImap(account)` port for APPEND/flags/moves; while B works it may still be a stub:
code against the `ImapPort` type and test with a small in-test stub of the port.

## Work

1. **Draft lifecycle** (`drafts.ts`): `createDraft(db, user, { accountId, kind, replyToMessageId? })`
   (prefills to/cc/subject per kind: reply → Reply-To or From; reply-all → plus To/Cc minus our own
   account addresses; forward → no recipients, attachments of the original as `source: "inoltro"`;
   subject «Re: »/«I: » without stacking), `getDraft`, `listDrafts(db, user, { status?, accountId? })`
   (for the approval desk: joined with the original message summary), `updateDraft(db, user, id,
   version, patch)` (optimistic: stale version → `UserError("La bozza è stata modificata altrove:
   ricarica")`; editing a `programmata` draft is refused unless it goes through `cancelSend` first;
   editing an AI draft keeps `origin: ai` but the UI shows «modificata da te» — add a boolean
   `editedByUser` in your shape, computed or stored, say which), `discardDraft`, `approveDraft(db, user,
   id, version, { sendAt? })` (the **only** way to `programmata`, per DESIGN; refuses `generazione`,
   empty recipients, invalid addresses, empty body, account without access, disabled account),
   `cancelSend(db, user, id)` (only while `programmata` and `sendAt > now`; back to `bozza`, clears
   approval), `retrySend` (from `errore`: back to `programmata` with a new `sendAt = now`, keeps the
   original approver but requires the current user to have access; record who retried).
2. **Sending** (`send/compose.ts`, `send/smtp.ts`, `drafts-worker.ts`): MIME with nodemailer
   `MailComposer` per DESIGN «Invio» (From, To/Cc/Bcc, `Message-ID` generated with the account
   domain, `In-Reply-To`/`References` (original References + original Message-ID, max 20),
   `renderOutgoing(body, signature)` from A, quoted original via `quoteForReply`, attachments streamed
   from uploads or from the original message through the IMAP port). `SmtpPort`: real nodemailer per
   account with `SMTP_TIMEOUTS`, `MAIL_TRANSPORT=outbox` writes like `outboxMailer` (same JSON plus
   `from`, `inReplyTo`, `references`, `messageId`, `accountId`). Worker step every 5 s: claim
   `programmata` + `approvedById IS NOT NULL` + `sendAt <= now` atomically, send, APPEND to Sent with
   `\Seen` (find the `sent` folder; none → skip with a warning stored on the draft), `\Answered` on the
   original + `answered=true`, status `inviata`, `sentAt`, `sentMessageId`, event `draft:update`,
   delete upload files. SMTP failure → `errore` + Italian message (no host/credentials) + `attempts`;
   APPEND failure after SMTP success → stays `inviata` with a stored warning (never resend). A crashed
   `in_invio` older than 10 min is **not** retried automatically (could double-send): mark `errore`
   with «Invio interrotto: controlla in Inviata prima di riprovare». `MAIL_SYNC=off` disables the step.
   Daily cleanup per DESIGN (old `scartata`/`inviata` drafts and their upload folders).
3. **Uploads** (`uploads.ts` + route): multipart upload to `${DATA_DIR}/mail-uploads/<draftId>/<id>`
   with total ≤ `mail.maxAttachmentsMb`, sanitized filenames, stored MIME sniffed only for
   display; delete; route checks session + draft access + draft editable.
4. **Unsubscribe** (`unsubscribe-http.ts`, `unsubscribe.ts`, `subscriptions.ts`):
   - `oneClickUnsubscribe(url, { fetch?, resolve? })` with the SSRF guard of DESIGN (https only;
     resolve all A/AAAA; reject private, loopback, link-local, CGNAT 100.64/10, multicast,
     unspecified, IPv4-mapped IPv6, ULA fc00::/7, documentation ranges; connect to the vetted IP with
     the original Host/SNI — use `https.request` with a custom `lookup` that returns only the vetted
     address; no redirects (3xx = failure «Il sito ha risposto con un reindirizzamento: completa dal
     sito»); 10 s timeout; body `List-Unsubscribe=One-Click`; generic User-Agent; response body
     discarded after 64 KB).
   - `unsubscribe(db, user, { accountId, key, method? })`: picks the method per DESIGN; mailto sends
     immediately from that account through your SMTP port (the one exception to approval: it is the
     user's explicit action — still record `actedById`), http-only returns `{ openUrl }` and sets
     `da_confermare`; refuses when the latest message of the list is spam/phishing or DKIM failed
     (Italian message from DESIGN). `confirmUnsubscribe(…, done: boolean)`, `keepSubscription`,
     `blockSender` (creates a `mail_rule` with `origin: blocco` → move to trash), `bulkCleanup(db, user,
     { accountId, key, action: "archive" | "trash" })` moving every message of that sender/list through
     B's `src/server/mail/actions.ts` functions (`archive`/`trash`). `listSubscriptions(db, user,
     filters)` = B's `subscriptionStats` joined with `mail_subscription` status rows (+ suggestion flag
     «Non le apri mai»: ≥ 4 in 90 days and readRate 0) + the summary sentence numbers of UX.md §5.
     Detect `seenAfterAt` during listing (latest message after `actedAt + 7 days`).
5. **Rules** (`rules-service.ts`): CRUD + reorder (admin; operators read-only), `createRuleFromSuggestion`,
   `previewRuleMatches(db, user, rule)` → count over existing INBOX messages (uses `matchRules`),
   `applyRuleNow(db, user, ruleId)` → applies the rule's actions to matching existing messages through
   B's actions, returns counts. `hits`/`lastHitAt` are updated by B's sync (tell B's report reader:
   export `recordRuleHits(db, ruleIds, now)` for B to call — B may already have written its own; if so
   use theirs and say so).

## Tests

The iron rule (a `da_approvare`/`bozza`/`generazione` draft is never sent even if the worker runs and
`sendAt` is in the past; only `approveDraft` makes it sendable; edit after approval → `bozza`; cancel
window; stale version), MIME headers for reply/reply-all/forward (threading, recipients, no own
address, subject prefixes), outbox output, APPEND + `\Answered` through a stub port, SMTP error
handling, interrupted `in_invio`, SSRF guard (each range, IPv6 forms, DNS returning one public and one
private address → refused, redirects refused, timeout), unsubscribe method choice and the spam refusal,
mailto unsubscribe goes through outbox, rules preview/apply, uploads limits and path safety.

## Report

`docs/posta/reports/D.md`: exported functions and shapes (UI agents wrap them in server actions), draft
state machine as implemented, outbox JSON format (e2e agent asserts on it), anything left open.
