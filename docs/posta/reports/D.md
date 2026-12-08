# Report D — drafts, sending, unsubscribe, rules

## Checks

`npx vitest run`: 99 files passed, 1 skipped (1822 tests, 3 skipped). `tsc --noEmit`: no errors. `eslint` on my files: clean. No build, browser run or real server.

## Files

- `src/server/mail/drafts.ts`, `drafts-worker.ts`, `uploads.ts`, `rules-service.ts`, `unsubscribe.ts`, `unsubscribe-http.ts`, `subscriptions.ts`
- `src/server/mail/send/{files,compose,smtp}.ts` (`smtp.ts` replaces A's stub; its types are unchanged)
- `src/app/api/posta/bozze/[id]/allegati/{route.ts,http.ts,[attachmentId]/route.ts}`
- `tests/unit/mail-drafts-kit.ts`, `mail-{drafts,send,uploads,unsubscribe,rules}.test.ts`

## Exports (server actions wrap these; all take `(db, user, …)`)

Drafts (`drafts.ts`):

- `getDraft(db,user,id): DraftView`
- `listDrafts(db,user,{status?: DraftStatus|DraftStatus[], accountId?}): DraftView[]` — default: open statuses, newest first; exactly `"da_approvare"`: priority desc, then oldest
- `createDraft(db,user,DraftCreateInput,{now?}): DraftView` — prefills recipients, subject, forwarded attachments
- `updateDraft(db,user,id,version,patch,{now?}): DraftView`
- `approveDraft(db,user,id,version,{sendAt?,now?}): DraftView`
- `cancelSend` / `retrySend(db,user,id,{now?}): DraftView`
- `discardDraft(db,user,id,{now?}): Promise<void>`

`DraftView` = row without `attachments/error/kbHash/aiRunId`, plus `attachments` (no path), `error` (only `errore`), `warning` (only `inviata`), `editedByUser`, `retriedById`, `costUsd`, `account`, `original` (null without access to its mailbox; `bodyText` only from `getDraft`), `quote` (only from `getDraft`).

Uploads (`uploads.ts`): `saveUpload(db,user,draftId,{name,data})` → `{attachment, attachments, version}`; `removeDraftAttachment(db,user,draftId,attachmentId)` → `{attachments, version}`.
Routes: `POST /api/posta/bozze/:id/allegati` (multipart field `file`) and `DELETE …/allegati/:attachmentId`, answering `{ok:true,…}` or `{ok:false,error}`. The UI must adopt the returned `version` and not run these in parallel with autosave.

Sending: `runSendTick(db,deps)`, `failInterruptedSends(db,now)`, `purgeOldDrafts(db,now)`, `startDraftsWorker(getDb)` (already called by B's `sync-worker.ts`); `send/smtp.ts`: `getSmtpPort(env)`, `testSmtpConnection(credentials)` for «Prova connessione».

Unsubscribe (`unsubscribe.ts`, ref = `{accountId,key}`):

- `unsubscribeInfo(db,user,ref)` — methods, chosen method, `mailto` preview, `refusal`, current row
- `unsubscribe(db,user,{...ref,method?})` → `{status,method,message,openUrl?}` — a failure is returned (`status:"errore"`), a spam refusal or no method is thrown
- `confirmUnsubscribe(db,user,ref,done)`, `keepSubscription(db,user,ref)`, `blockSender(db,user,ref)`
- `bulkCleanup(db,user,{...ref,action:"archive"|"trash"})` → `{ok,failed}`

Iscrizioni page (`subscriptions.ts`): `listSubscriptions(db,user,{accountId?,status?,suggestedOnly?},{now?})` → `{items: SubscriptionView[], summary:{senders,emails90,neverOpened}}`. Items carry B's numbers, `methods/method/mailto/refusal` and `status/actedAt/actedById/actedMethod/error/seenAfterAt/suggested`; suggested first, then by volume.

Rules (`rules-service.ts`): `listRules`, `createRule`, `updateRule(db,admin,id,input)`, `setRuleEnabled`, `deleteRule`, `reorderRules(db,admin,ids)`, `createRuleFromSuggestion(db,admin,{fromAddress,accountId,category})`, `previewRuleMatches(db,user,{accountId?,conditions}): number`, `applyRuleNow(db,admin,ruleId)` → `{matched,moved,markedRead,updated,failed}`, `recordRuleHits` (B's sync counts hits itself).

## Draft state machine

| from | action | to |
|---|---|---|
| — | `createDraft` | `bozza` |
| `generazione` | assistant finishes (C) | `da_approvare` |
| `bozza`, `da_approvare` | edit | same status, approval cleared |
| `errore` | edit / upload | `bozza` |
| `bozza`, `da_approvare`, `errore` | `approveDraft` | `programmata` |
| `programmata`, time not reached | `cancelSend` | `bozza` |
| `programmata`, due and approved | worker claim | `in_invio` |
| `in_invio` | sent | `inviata` |
| `in_invio` | failure, or older than 10 min | `errore` |
| `errore` with approver | `retrySend` | `programmata` (same approver) |
| editable or `generazione` | `discardDraft` | `scartata` |

Only `approveDraft` produces a sendable row: it needs a real, non-banned user with access to the sending and source mailboxes. The worker checks the approver again at send time. A send is never retried automatically.

## Outbox JSON (`MAIL_TRANSPORT=outbox`)

`${DATA_DIR}/outbox/<epoch-ms>-<8hex>.json`:
`{date, from, to, cc?, bcc?, subject, text, html?, attachments:[{filename,size}], inReplyTo?, references?: string[], messageId, accountId}` — `from/to/cc/bcc` are formatted strings. The `mailto:` unsubscribe uses the same format.

## Decisions DESIGN did not cover

- `editedByUser` and `retriedById` live in `setting` rows `mail_draft:<id>` (no new migration).
- One-click only on port 443.
- The draft is marked `inviata` before the IMAP APPEND; an APPEND failure or partial rejection is a `warning`.
- `applyRuleNow` keeps category and priority that a person corrected.
- `bulkCleanup` never trashes from Trash (that would delete for good).
- Only `attiva` senders are suggested. A suggested sender can also carry a `refusal`: the UI must disable «Disiscrivi» for it, also in «Rivedi le N».
- The Iscrizioni summary follows the mailbox filter only. Senders already dealt with stay listed after they go quiet.

## Requested changes in files I don't own

- `next.config.ts`: `proxyClientMaxBodySize: "16mb"` truncates uploads above about 15.5 MB, while `mail.maxAttachmentsMb` defaults to 20 (max 50). Raise it to about `"52mb"`.
- A (`domain/mail/rules.ts`): add an exact sender-address condition. `blockSender` and suggestions use `fromContains`, a substring match on address and name, so blocking `ann@x.it` also bins `joann@x.it`.

## Known limits

- Reply and forward quotes use the stored `bodyText` (at most 32 KB; null for Spam and Trash).
- No test covers the two upload route handlers or `startDraftsWorker`'s timers.
- Rule apply and bulk clean-up are tested with injected actions; B's real `actions.ts` is only type-checked against them.
- Nothing was run against a real SMTP, IMAP or unsubscribe server.

## Coordinator follow-up

- `next.config.ts` `proxyClientMaxBodySize` raised to `"26mb"`, and `mail.maxAttachmentsMb` capped at 25 (not 50): most SMTP servers refuse bigger messages, and a 52 MB body buffer is too much under pm2's 400 MB limit.
- New exact condition `RuleConditions.fromAddress` (case-insensitive equality). `blockSender`, `createRuleFromSuggestion` and C's suggestion coverage now use it; `fromContains` stays for user-written rules. UI (G): offer «Mittente esatto» in the rule editor.
