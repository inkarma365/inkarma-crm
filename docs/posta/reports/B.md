# Agent B — IMAP, sync, queries, actions, read routes

Checks on 2026-12-08: `tsc --noEmit` clean (whole project), eslint clean on B's files, `npx vitest run`
104 files passed, 1 skipped (1933 tests passed, 3 skipped). Build and Playwright not run.

## Files

- `src/server/mail/imap/{common,types,imapflow,fake,index,pool}.ts`
- `src/server/mail/{sync,sync-worker,idle,body,sanitize,attachments,search,queries,actions,customer-context,subscriptions-stats}.ts`
- `src/server/mail/message-access.ts` (new, not in the prompt's list: shared access checks)
- `src/app/api/posta/{eventi,messaggi,allegati,destinatari}/**` (helper: `messaggi/http.ts`)
- `src/instrumentation.ts`: additive block that calls `startMailWorker(getDb)` unless `MAIL_SYNC=off`
  (I did not touch `monitor-worker.ts`)
- `tests/fixtures/mail/{info,supporto,amministrazione}@example.com.json`
- `tests/unit/mail-sync-kit.ts`, `mail-{sync,sanitize,queries,imap-fake,routes}.test.ts`

## What other agents use

All of these take `(db, user, …)` and check mailbox access, except where the signature shows otherwise.
`deps?: Partial<MailDeps>` where `MailDeps = {now, openImap, sendPush, secretsKey?}`.

**IMAP** (`imap/pool.ts`): `mailDeps(overrides?)`, `withImap(db, accountId, fn, deps?)` (serialized per
mailbox: never nest it, never let a stream escape), `openAccountImap(db, accountId, deps?)`,
`closeImapPool()`. Fake: `FakeImapServer`, `fakeImapServer(email)`, `setFakeImapServer`, `resetFakeImap`.
With the fake, password `password-errata` fails authentication and host `irraggiungibile.*` is unreachable.

**Sync**: `syncAccount(db, accountId, deps?, {onlyInbox?}) → {status: "ok"|"errore"|"occupata"|"spenta",
added, updated, removed, error?}` (never throws), `updateFolderCounts(db, accountId)`, `htmlToPlainText(html)`;
`syncAllAccounts(db, deps?)`, `wakeSnoozed(db, deps?)`, `purgeOldAiRuns(db, now?)`,
`startMailWorker(getDb, env?)`.

**Queries** (all dates are epoch ms):

- `listMessages(db, user, {view?, accountId?, folderId?, query?, cursor?, limit?, sort?: "data"|"importanza"})
  → {items, nextCursor}`. Item: `id, ids, threadId, accountId, account{id,name,color,monogram}, folderId,
  folderUse, from, to, subject, snippet, summary, category, priority, seen, flagged, hasAttachments,
  receivedAt, wokeAt, snoozedUntil, threadCount, hasDraft, needsReply, triageStatus`.
  `ids` = every message of the thread in that list: pass it to the actions.
- `await getThread(db, user, id, deps?)` → `{threadId, openedId, subject, account{…, email, displayName,
  aiEnabled}, messages (oldest first, with folderPath/folderUse, bodyText, truncated, hasHtml, showImages,
  attachments, unsubscribe, auth, triage fields), hasDraft}`. It marks nothing as read.
- `getCounts(db, user)` → `{views, accounts[{stamp, email, enabled, status, error, lastSyncAt, unread,
  folders[]}], urgentUnread, importantUnread, badge}`. `badge` = drafts to approve + urgent unread.
- `suggestRecipients(db, user, q)`, `getCustomerContext(db, fromAddress)`,
  `subscriptionStats(db, user, {accountId?, now?})`, `subscriptionKey(listId, from)`.

**Actions** (`actions.ts`, return `{ok, failed: [{id, error}]}`, at most 500 ids): `markRead(…, seen)`,
`setFlagged(…, flagged)`, `moveTo(…, folderId | specialUse)`, `archive` (creates `Archive` if missing),
`trash`, `deleteForever` (Trash/Junk only), `markSpam`, `markNotSpam`,
`setTriageOverride(…, {category?, priority?})`, `snooze(…, until | null)` (whole conversation).

**Bodies and downloads**: `getMessageBody(db, user, id, {images?}, deps?) → {html, blockedImages, images}`,
`ensureBodyText(db, messageId, deps?)`, `showImagesFor(db, address)`,
`setSenderImages(db, address, show)` (for the «mostra sempre» button), `openAttachment`,
`openMessageSource`, `getRawHeaders`. Blocked remote images are counted in
`<body data-immagini-bloccate="N">`.

## Routes (session required; errors are `401/404/502/400/500` with an Italian message)

- `GET /api/posta/messaggi?vista=&casella=&cartella=&q=&cursor=&ordine=&limite=`
- `GET /api/posta/messaggi/conteggi`
- `GET /api/posta/messaggi/[id]` → `{thread, customer, customerAddress}`
- `GET /api/posta/messaggi/[id]/corpo?immagini=0|1` (HTML with CSP; header `X-Immagini-Bloccate`)
- `GET /api/posta/messaggi/[id]/eml`, `GET /api/posta/messaggi/[id]/intestazioni` → `{headers}`
- `GET /api/posta/allegati/[messageId]/[partId]?inline=1` (inline only for images and PDF)
- `GET /api/posta/destinatari?q=` → `{items}`
- `GET /api/posta/eventi`: SSE, `data: <MailEvent JSON>`, filtered by mailbox access, closes after 30 min

## Decisions DESIGN did not cover

- `types.ts`: `ImapError extends UserError`; optional `ImapPort.createFolder`; `fetchChanges(path, "0")`
  lists all flags, so servers without CONDSTORE work.
- `startMailWorker` also starts C's `startTriageWorker` and D's `startDraftsWorker` (nobody else did).
- Failed logins are throttled so the mail server does not ban the CRM: after two refused passwords the
  periodic round retries every 30 min, and IDLE waits while the mailbox is in error. Saving a new password
  clears it. Admins get a push after three consecutive sync failures.
- `X-Spam: Yes` raises the stored `spamScore` to at least `SPAM_CERTAIN_SCORE`.
- Sync sends the new-mail push only for messages whose triage is `saltato`; the others are notified by C.
- Rule results `noAutoDraft`/`notify` are not stored; triage runs `matchRules` again.
- A rule that moves to a folder the mailbox does not have is ignored.
- Searching from the inbox view looks in every folder except Junk and Trash.

## Requested changes in files I don't own

- `playwright.config.ts`: add `MAIL_IMAP_TRANSPORT: "fake"` to the web server `env`, so e2e never opens a
  real mailbox.

## Unfinished or known-weak

- The imapflow adapter has not been run against a live server (tests never touch the network). Check
  connect, first sync, IDLE, move and flags on a test mailbox before relying on it.
- There is no server function for «Salva nei File» on an attachment.
- A message moved on a server without UIDPLUS stays unusable ("in fase di spostamento") until the next
  sync of the destination folder.

## Coordinator follow-up

- `playwright.config.ts` now sets `MAIL_IMAP_TRANSPORT=fake`, `OPENROUTER_TRANSPORT=fake` and an empty
  `OPENROUTER_API_KEY` for the e2e server.
