# Agent B — IMAP, synchronization and reading

Read `docs/posta/prompts/_comune.md` first and follow it, then `docs/posta/reports/A.md`. You work at
the same time as C (AI) and D (sending, approval, unsubscribe, rules). Implement DESIGN
«Sincronizzazione», «Lettura» and «Tempo reale» (server side) and the read APIs the UI will use.

## You own

- `src/server/mail/imap/**` (fill A's stubs: `index.ts`, real adapter `imapflow.ts`, fake adapter
  `fake.ts`; keep `types.ts` signatures — if you must change one, say so in the report)
- `src/server/mail/sync.ts`, `sync-worker.ts`, `idle.ts`, `body.ts`, `sanitize.ts`, `attachments.ts`,
  `search.ts`, `queries.ts`, `actions.ts`, `customer-context.ts`, `subscriptions-stats.ts` (new)
- `src/server/monitor-worker.ts` (only to register the mail steps — or a separate
  `startMailWorker` called from `src/instrumentation.ts`; you own both edits, keep them minimal)
- `src/app/api/posta/eventi/route.ts`, `src/app/api/posta/messaggi/**` (list JSON, thread JSON, body
  HTML, .eml, headers), `src/app/api/posta/allegati/**`
- `tests/fixtures/mail/**`, `tests/unit/mail-sync*.test.ts`, `mail-sanitize*.test.ts`,
  `mail-queries*.test.ts`, `mail-imap-fake*.test.ts`, `mail-routes*.test.ts`

Not yours: `src/server/mail/drafts*`, `send/**`, `unsubscribe*`, `rules*` (D), `src/server/ai/**` (C),
anything under `src/app/(app)/**` and `src/components/**` (UI agents).

## Work

1. **Adapters.** `imapflow` adapter implementing `ImapPort` exactly per DESIGN: special-use detection
   with name fallbacks, CONDSTORE/QRESYNC when the server advertises them, `download` of single parts
   in streaming (never the whole source for sync), timeouts (connect 15 s, greeting 10 s, socket 60 s;
   IDLE handled by imapflow), logger off (imapflow logs credentials at debug level: pass
   `logger: false`), errors mapped to Italian `UserError`s without hostnames or credentials
   («Password rifiutata dal server», «Server IMAP non raggiungibile», «Certificato non valido»,
   «Connessione scaduta»). The fake adapter: in memory, loads `tests/fixtures/mail/*.json` when
   `MAIL_IMAP_TRANSPORT=fake` (one file per account email, folders with messages: headers, flags,
   text/html parts, attachments as base64 small files), supports every port method (flags, move,
   append, expunge, uid validity change, `idle` callback) and exposes a test helper to inject a new
   message. Write fixtures for **3 accounts** in Italian with realistic agency mail: a customer asking
   a quote (with a reply thread and an xlsx attachment), an urgent support request, a registry
   notification, a commercialista with an F24 PDF, two newsletters with `List-Unsubscribe` (one with
   RFC 8058 one-click, one mailto), a spam with Rspamd headers, a phishing imitating the agency domain
   with failed DKIM, an HTML newsletter with remote images, tracking pixel and a `<script>`, Sent items
   replying to the customer. All addresses `@example.com`/`.example` domains. The e2e user story in
   DESIGN «Test richiesti» must be possible with them.
2. **Sync** (`sync.ts`): `syncAccount(db, accountId, deps, opts)` per DESIGN (lease, folders, UID
   validity, new UIDs, flag changes, deletions, window `syncDays`, text body download ≤ 32 KB with
   `html-to-text` fallback, snippet, thread id via `src/domain/mail/thread.ts`, `heuristicSignals`,
   `isBulk`, list headers, auth results, spam score; for new INBOX messages apply rules with
   `matchRules` from `src/domain/mail/rules.ts` (actions: move/markRead/category/priority/skipAi/
   noAutoDraft — execute moves through the port) then set `triageStatus` per DESIGN, publish events,
   update folder counts, `syncState`. First-sync backfill: messages older than
   `ai.triageBackfillDays` get `triageStatus = saltato`. Push notifications for new messages are sent
   by C after triage (priority is known then) — do **not** notify here, except when the account has
   `aiEnabled = false` or the message was `saltato`: then notify only if `notifyLevel = tutte`.
   `sync-worker.ts`: worker step every 2 min for all enabled accounts (max 4 in parallel) + IDLE
   manager (`idle.ts`: one IDLE connection per enabled account, reconnect with backoff, on EXISTS run a
   quick INBOX sync), started when `MAIL_SYNC !== "off"` and not during build; stop on process exit.
   After 3 consecutive failed rounds: push to admins once (use `pushToUser` from
   `src/server/notify.ts`), and again only after recovery + new failure. Purge `ai_run` older than 180
   days in the daily cleanup step.
3. **Reading** (`body.ts`, `sanitize.ts`, `attachments.ts`): `getMessageBody(db, user, messageId,
   { images })` → sanitized HTML document (or plain text) per DESIGN «Lettura» with the LRU cache;
   `sanitize.ts` exported pure function `sanitizeEmailHtml(html, { allowRemoteImages, cidUrl })` with
   tests for at least 25 XSS vectors (script, svg onload, `javascript:` in href/src/srcset/formaction,
   `<meta http-equiv=refresh>`, `<base>`, CSS `expression()`/`url(javascript:)`, `<form>`, `<iframe>`,
   `<object>`, `<embed>`, data: HTML links, entity-encoded schemes, nested comments) + remote image
   blocking (`img src`, `srcset`, `background` attribute, inline `style` `url(http…)`) + `cid:`.
   Attachments: streaming download through the port with safe headers; images/PDF inline only with
   `?inline=1`; `text/html`, SVG and XML always as download. `.eml` capped at 50 MB, headers view 64 KB.
4. **Queries** (`queries.ts`, `search.ts`) — the read API for the UI; everything filtered by
   `accessibleAccountIds`:
   - `listMessages(db, user, { view?, accountId?, folderId?, query?, cursor?, limit=50, sort:
     "data"|"importanza" })` → `{ items: MessageListItem[], nextCursor }` grouped **by thread** (latest
     message per thread in the scope, with `threadCount`, `hasDraft` = a `mail_draft` in
     `da_approvare`/`bozza` for the thread). Views per DESIGN/UX: `arrivo` (all INBOX folders,
     not snoozed), `approvare` (threads with a `da_approvare` draft), `importanti` (priority ≥ 2,
     INBOX, unarchived), `rispondere` (`needsReply` and not `answered`), `attesa` (follow-up: our last
     message in the thread is in Sent, older than `mail.followUpDays`, no later inbound), `stella`,
     `rimandate` (snoozed in the future), `newsletter` (`isBulk` or category newsletter/promozione),
     `spam` (category spam/phishing not yet in Junk, plus Junk folders).
     Search via FTS5 + the typed filters from `src/domain/mail/search-query.ts`. Keyset pagination
     (cursor = `receivedAt|id`). `MessageListItem` has what a row needs (UX.md «Riga»): ids, account
     id/color/monogram/name, from, subject, snippet, summary, category, priority, seen, flagged,
     hasAttachments, receivedAt, threadCount, hasDraft, needsReply, triageStatus.
   - `getThread(db, user, messageId)` → messages of the thread (oldest first) with headers, flags,
     attachments, triage, `bodyText`, `hasHtml`, plus the account; marks nothing as read.
   - `getCounts(db, user)` → per view and per account/folder unread counts (one query per group, not
     per folder) — used by the rail and the nav badge (`badge = approvare + urgent unread`).
   - `suggestRecipients(db, user, q)` → CRM customers (name+email) + addresses seen in accessible
     accounts, max 10.
   - `getCustomerContext(db, fromAddress)` (`customer-context.ts`) per DESIGN «Contesto cliente».
   - `subscriptions-stats.ts`: `subscriptionStats(db, user, { accountId? })` → per (account, list key):
     name, address, count30, count90, readRate, lastReceivedAt, methods (latest headers), category of
     the latest message, auth status — D uses it for the Iscrizioni page; keep it a pure query.
5. **Actions** (`actions.ts`): `markRead(db, user, ids, seen)`, `setFlagged`, `archive` (to the
   account's archive folder, or create `Archive` if missing), `trash`, `deleteForever` (only from
   Trash/Junk), `moveTo(folderId)`, `markSpam`/`markNotSpam` (writes `mail_feedback` too — C reads it),
   `snooze(until | null)`, `setTriageOverride({ category?, priority? })` (writes `mail_feedback`,
   `triageSource = utente`). IMAP first, then DB, then events. Accept message ids across accounts in
   one call (bulk) and group per account; partial failures return `{ ok: id[], failed: { id, error }[] }`.
6. **Routes** (all: session required — the proxy only checks the cookie, call `requireUser()`/
   `getSessionUser()` — plus account access; 404 on foreign ids):
   - `GET /api/posta/eventi` SSE per DESIGN.
   - `GET /api/posta/messaggi?vista=&casella=&cartella=&q=&cursor=&ordine=` → `listMessages` JSON;
     `GET /api/posta/messaggi/conteggi` → `getCounts`.
   - `GET /api/posta/messaggi/[id]` → `getThread` + customer context.
   - `GET /api/posta/messaggi/[id]/corpo?immagini=0|1`, `/eml`, `/intestazioni`.
   - `GET /api/posta/allegati/[messageId]/[partId]?inline=1`.
   - `GET /api/posta/destinatari?q=` → `suggestRecipients`.
   Mutations are **server functions** the UI agents wrap in their own `actions.ts`: export them from
   `actions.ts` with `(db, user, …)` signatures.

## Tests

Sync against the fake adapter (new message, flag change, deletion, UID validity reset, lease held by
another owner, rules applied, triage status, backfill), sanitizer vectors, queries per view
(including access filtering and follow-up), pagination stability, attachment route headers, SSE route
filters events by access.

## Report

`docs/posta/reports/B.md`: every exported function/route with signature and JSON shapes, fixture
accounts (emails, what each message demonstrates — the e2e agent needs this), and limits.
