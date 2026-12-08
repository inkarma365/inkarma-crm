# Agent A — foundations: report

Status: all steps of `prompts/A-fondamenta.md` done. `tsc --noEmit` clean, `eslint` clean on my
files, whole unit suite green (86 files passed, 1 skipped; 1581 tests passed, 3 skipped).
Nothing committed.

## For the coordinator

1. **Migration chain.** `drizzle/20261208112021_posta/` is generated on top of
   `drizzle/20261208111611_google_calendar/` (unrelated work, uncommitted in this checkout). Its
   snapshot's `prevIds` points to that one. If the Google Calendar migration is renamed, keep it
   earlier than `20261208112021`; if it is regenerated or dropped, the posta snapshot must be fixed
   (and the hand-written SQL at the end of `migration.sql` kept).
2. `CHANGELOG.md` (not mine) still contains `<TIMESTAMP-DA-SISTEMARE>_google_calendar`.
3. `.env.example`, `src/lib/deploy-env.ts`, `src/db/schema.ts` and `tests/unit/deploy-env.test.ts`
   also hold Google Calendar changes; mine are separate hunks.

## Dependencies

| package | version |
|---|---|
| `imapflow` | 2.12.2 |
| `sanitize-html` | 2.18.2 |
| `html-to-text` | 10.0.1 |
| `fflate` | 0.8.3 (0.8.4 was too recent) |
| `@types/sanitize-html` (dev) | 2.16.2 |
| `@types/html-to-text` (dev) | 9.0.4 |

Exact versions, ≥ 14 days old, 55 packages added to the lock, no `.node` files. `html-to-text` 10
has no types of its own and `@types` stops at 9: check the signature if something does not match.
`sanitize-html` loads an ESM-only `htmlparser2` (works with `require` on Node 22).

## Database

Migration `drizzle/20261208112021_posta/`. Export = SQL name: columns (as in the code).

- `mailAccount` = `mail_account`: id, name, email (unique), displayName, purpose, color, monogram,
  imapHost, imapPort, imapSecurity, smtpHost, smtpPort, smtpSecurity, username, passwordEnc,
  signature, syncDays, enabled, aiEnabled, draftModel, triageModel, autoDraft, spamAction, tone,
  language, notifyLevel, sortOrder, syncState (JSON `SyncState`), syncLeaseUntil, syncLeaseOwner,
  createdAt, updatedAt
- `mailAccountAccess` = `mail_account_access`: accountId, userId (PK both), notify
- `mailFolder` = `mail_folder`: id, accountId, path, name, delimiter, specialUse, uidValidity,
  uidNext, highestModseq, total, unread, syncEnabled, lastSyncAt. Unique (accountId, path)
- `mailMessage` = `mail_message`: id, accountId, folderId, uid, uidValidity, messageId, inReplyTo,
  references, threadId, subject, fromName, fromAddress, to, cc, replyTo, date, receivedAt, seen,
  flagged, answered, draft, size, snippet, hasAttachments, attachments, bodyText, bodyState, listId,
  listUnsubscribe, listUnsubscribePost, isBulk, auth, spamScore, category, priority, needsReply,
  summary, triage, triageStatus, triageSource, triagedAt, triageAttempts, triageRetryAt,
  snoozedUntil, wokeAt, createdAt. Unique (folderId, uidValidity, uid)
- `mailDraft` = `mail_draft`: id, accountId, kind, replyToMessageId (set null), threadId, to, cc,
  bcc, subject, body, attachments, status, origin, instructions, tone, aiNotes, aiRunId, model,
  skillsUsed, kbHash, version, createdById, approvedById, approvedAt, sendAt, sentAt,
  sentMessageId, error, attempts, createdAt, updatedAt
- `mailSubscription` = `mail_subscription`: id, accountId, key, fromName, fromAddress, listId,
  methods, status, actedAt, actedById, method, error, seenAfterAt. Unique (accountId, key)
- `mailRule` = `mail_rule`: id, accountId (null = all), name, enabled, sortOrder, conditions,
  actions, origin, hits, lastHitAt, createdAt
- `mailSenderPref` = `mail_sender_pref`: address (PK), showImages
- `mailFeedback` = `mail_feedback`: id, accountId, messageId (set null), fromAddress, subject,
  before, after, userId, createdAt
- `aiKbDoc` = `ai_kb_doc`: id, title, content, scope, enabled, sortOrder, updatedById, createdAt,
  updatedAt
- `mailAccountKb` = `mail_account_kb`: accountId, docId (PK both)
- `aiSkill` = `ai_skill`: id, name (unique), title, description, body, files, source, enabled,
  version, createdAt, updatedAt
- `mailAccountSkill` = `mail_account_skill`: accountId, skillId (PK both), mode
- `aiRun` = `ai_run`: id, kind, accountId, messageId, draftId, userId, model, status, promptTokens,
  completionTokens, cachedTokens, costUsd, durationMs, error, createdAt

IDs are text: generate them with `randomUUID()`. Timestamps are `Date` (the `ts()` helper).
Account-owned rows cascade on mailbox delete. `ai_run` has no FKs (spending history stays);
`userId` / `*ById` columns have no FK to `user`.

### Columns and defaults DESIGN did not spell out

- `triageStatus` defaults to `saltato`: **B must set `da_fare`** on the new INBOX messages that the
  AI (C) has to triage.
- `triageAttempts`, `triageRetryAt` (C): for `da_fare` "not before"; for `in_corso` the claim expiry.
- `wokeAt`: when a snooze ends set `wokeAt` and `snoozedUntil = null`; the list sorts by `wokeAt`
  when present.
- `priority` is nullable (not decided yet). `mailDraft.createdById` null = automatic draft;
  `version` starts at 1; `status` defaults to `bozza`.
- Extra indexes on FK columns, `threadId`, `fromAddress`.

### Full-text search (FTS decision)

Node 22's SQLite (3.54.1) supports `contentless_delete=1`, so `mail_message_fts(subject, people,
body)` is contentless FTS5, `unicode61 remove_diacritics 2`, `rowid` = `mail_message.rowid`, kept by
triggers `_ai`, `_au` (only on subject, bodyText, fromName, fromAddress, to, cc) and `_ad`. It stores
no text: no `snippet()`/`highlight()`.

```sql
select m.* from mail_message_fts f join mail_message m on m.rowid = f.rowid
where mail_message_fts match ?   -- ftsMatchExpression(parseSearchQuery(input))
```

## Traps

- Never `INSERT OR REPLACE` on `mail_message`: use `onConflictDoNothing` / `onConflictDoUpdate`.
- B, on an IMAP move: update the row (folderId, uid from `move()`'s map) instead of delete + insert,
  so `mail_draft.replyToMessageId` survives. D can fall back on `threadId`.
- B, threading: a reply can sync before its original (INBOX before Sent). `pickThreadId` looks at
  ancestors only, so also look for known messages whose `inReplyTo` is the new `messageId`.
- `people` in the FTS table includes recipients: for `da:` / `a:` also filter on the columns.
- In raw SQL quote `"to"`, `"references"`, `"before"`, `"after"`, `"key"`.
- `deleteAccount` removes database rows only: upload files under `DATA_DIR/mail-uploads` are D's to
  clean up.
- `openImap`, `getSmtpPort` and `getLlm` (when configured) throw `not implemented` until B, D, C
  fill them. The UI can use `isAiConfigured()`.

## `src/domain/mail/` (pure, client-safe)

**types.ts** — arrays `as const` + type + Italian `*_LABELS` where the UI shows them:
`MailboxColor`, `MailSecurity`, `AutoDraftMode`, `SpamAction`, `NotifyLevel`, `SyncStatus`,
`SpecialUse` (+ `SPECIAL_USE_ORDER`), `BodyState`, `AuthResult`, `Category`, `Priority` (0–3),
`TriageStatus`, `TriageSource`, `SuggestedAction`, `DraftKind`, `DraftStatus`, `DraftOrigin`,
`DraftTone` (`casella|formale|cordiale|sintetico`), `SubscriptionStatus`, `UnsubscribeMethod`,
`RuleOrigin`, `KbScope`, `SkillSource`, `SkillMode`, `AiRunKind`, `AiRunStatus`, `MailView`,
`MailEventType`; `MODEL_SLUG`.

```ts
SyncState = { status; lastSyncAt?: number; error?: string; errorAt?: number; failures?: number; alerted?: boolean }
Address = { name: string; address: string }
AttachmentMeta = { partId; filename; mime; size; cid?; inline }
AuthResults = { spf?; dkim?; dmarc? }
Triage = { category; priority; needsReply; isSpam; isPhishing; confidence; summary; keyPoints: string[];
           deadline: string | null; suggestedAction; reason; language }
TriageSnapshot = { category: Category | null; priority: Priority | null; isSpam }
DraftAttachment = { id; filename; mime; size; source: "upload" | "inoltro"; path?; messageId?; partId? }
DraftOut = { subject: string | null; body; notes: string[] }
UnsubscribeMethods = { oneClickUrl?; httpUrl?; mailto?: { to; subject?; body? } }
RuleConditions = { fromContains?; fromDomain?; toContains?; subjectContains?; listId?; category? }
RuleActions = { moveTo?: string; markRead?; setCategory?; setPriority?; skipAi?; noAutoDraft?; notify? }
MailRule = { id; accountId: string | null; name; enabled; sortOrder; conditions; actions }
SkillFile = { path; content }
MailEvent = { type: MailEventType; accountId; ids?: string[] }
MAIL_VIEWS: { slug, label }[]; isMailView(v); mailViewHref(view)  // /posta, /posta/approvare, /posta/vista/<slug>
```

**colors.ts** — `MAILBOX_COLORS: {key,label,light,dark,text,textDark}[]`, `mailboxColor(key)`,
`STAMP_BG` / `STAMP_TEXT: Record<MailboxColor, string>` (static classes), `defaultMonogram(name)`.

**addresses.ts** — `isEmailAddress(v)`, `normalizeEmail(v)`, `normalizeAddress(a): Address | null`,
`normalizeAddressList(list)`, `splitAddressList(s)`, `parseAddress(s): Address | null`,
`parseAddressList(s): {addresses, invalid}`, `formatMailAddress(a)`, `formatMailAddressList(l)`,
`dedupeAddresses(list, exclude?)`, `domainOf(address)`, `displayName(a)`.

**thread.ts** — `SUBJECT_THREAD_DAYS`, `hasReplyPrefix(s)`, `normalizeSubject(s)`,
`parseMessageIds(header)`, `normalizeMessageId(raw): "<l@r>" | null`,
`ancestorIds(inReplyTo, references)`,
`pickThreadId(knownByMessageId: Map<messageId, threadId>, inReplyTo, references): string | null`,
`pickThreadBySubject({subject, participants, date}, candidates: ThreadCandidate[]): string | null`.

**text.ts** — `SNIPPET_MAX`, `BODY_TEXT_MAX_BYTES`, `stripQuotedText(t)`, `makeSnippet(t)`,
`truncateUtf8(t, max?): {text, truncated}`.

**unsubscribe.ts** — `parseListUnsubscribe(header, postHeader?: string | boolean | null): UnsubscribeMethods`
(accepts the stored boolean), `bestUnsubscribeMethod(methods): UnsubscribeMethod | null`.

**heuristics.ts** — `MailHeaders = Record<string, string | string[] | undefined>`,
`SPAM_CERTAIN_SCORE`, `parseListId(v)`, `parseAuthenticationResults(v)`, `parseSpamScore(headers)`,
`heuristicSignals(headers): {isBulk, isAutomated, spamCertain, authFailed, spamScore, auth, listId, notes}`.

**rules.ts** — `RuleSubject = {accountId, fromAddress, fromName?, to, cc?, subject, listId?, category?}`,
`matchRules(rules, message): {matched, actions}`.

**outgoing.ts** — `renderOutgoing(body, signature = "", quote = ""): {text, html}`,
`quoteForReply({fromName?, fromAddress, date, bodyText?}): string`.

**search-query.ts** — `parseSearchQuery(s): {words, phrases, from, to, subject, hasAttachments?,
unread?, flagged?, category?, before?, after?}` (dates `YYYY-MM-DD`),
`ftsMatchExpression(q): string | null` (null = no text to match).

**validation.ts** — `MAIL_LIMITS`, `modelSlugSchema`, `accountCreateSchema`, `accountUpdateSchema`
(partial; password `""` = keep), `ruleConditionsSchema`, `ruleActionsSchema`, `ruleSchema`,
`kbDocSchema` (with `accountIds`), `skillFileSchema`, `skillNameSchema`, `skillSchema`,
`addressSchema`, `draftCreateSchema`, `draftUpdateSchema` (`version` required),
`draftGenerateSchema` (`{messageId?, draftId?, accountId?, kind, instructions, tone, model?,
skillIds?, revise}`); input types `AccountCreateInput`, `AccountUpdateInput`, `RuleInput`,
`KbDocInput`, `SkillInput`, `DraftCreateInput`, `DraftUpdateInput`, `DraftGenerateInput`.

## Settings

`getSettings(db).ai` = `{defaultDraftModel, defaultTriageModel, monthlyBudgetUsd,
triageBackfillDays, baseInstructions}`; `.mail` = `{undoSeconds, showSummaries, followUpDays,
maxAttachmentsMb, presetHost}`. `updateSettings(db, {ai: {...}, mail: {...}})` patches single
fields. Schemas `aiSettingsSchema`, `mailSettingsSchema` in `src/domain/settings-validation.ts`.

## Server

**`server/mail/access.ts`** — `MailUser = {id, role}`, `ACCOUNT_NOT_FOUND`, `canManageMail(user)`,
`assertMailAdmin(user)`, `accessibleAccountIds(db, user): string[]`,
`canAccessAccount(db, user, id): boolean`, `assertAccountAccess(db, user, id): void`,
`mailNotifyUserIds(db, accountId): string[]` (allowed users with notify on, plus administrators who
did not turn it off; never banned).

**`server/mail/accounts.ts`** (server only; clients may `import type`):

```ts
MailAccountPublic          // row without passwordEnc, syncLeaseUntil, syncLeaseOwner
AccountCredentials         // id, name, email, displayName, imap*, smtp*, username, signature, syncDays, password
AccountOptions = { now?: Date; secretsKey?: string }
listAccounts(db, user): MailAccountPublic[]
getAccount(db, user, id): MailAccountPublic
createAccount(db, admin, input: AccountCreateInput, opts?): MailAccountPublic
updateAccount(db, admin, id, patch: AccountUpdateInput, opts?): MailAccountPublic
deleteAccount(db, admin, id): void
getAccountAccess(db, admin, accountId): { userId; notify }[]
setAccountAccess(db, admin, accountId, userIds: string[], notify?: Record<userId, boolean>): void
reorderAccounts(db, admin, ids: string[]): void       // all the ids, new order
getAccountCredentials(db, id, opts?): AccountCredentials   // no user check
```

They validate with zod (a `ZodError` carries the Italian messages) and throw `UserError` otherwise.
Changing imapHost/port/security, username or password resets `syncState` to `mai`.

**`server/mail/events.ts`** (complete) — `publishMailEvent(event)`,
`subscribeMailEvents(listener): () => void`. The subscriber filters by the user's mailboxes.

## Ports (types complete, implementations to write)

- **B**: `server/mail/imap/types.ts` (`ImapPort`, `ImapError(kind, message?)`,
  `IMAP_ERROR_MESSAGES`, `IMAP_FLAGS`, `FETCHED_HEADERS`, `ImapFolderInfo`, `ImapFolderStatus`,
  `ImapHeaderMessage`, `ImapEnvelope`, `ImapBodySummary`, `ImapRange`, `ImapChanges`,
  `ImapBodyContent`, `ImapDownload`, `ImapEvents`); `imap/index.ts`:
  `openImap(account: AccountCredentials): Promise<ImapPort>`. Methods: `listFolders`, `status`,
  `fetchHeaders(path, range)`, `fetchChanges(path, changedSince)`,
  `fetchBodyParts(path, uid, partIds, {maxBytes})`, `downloadPart(path, uid, partId)`,
  `downloadSource(path, uid, maxBytes)`, `addFlags`, `removeFlags`, `move`, `delete`,
  `append(path, raw, flags)`, `searchUids(path, since?)`, `idle(path, events, signal)`, `close`.
  Only `ImapError` messages may reach `syncState.error`.
- **D**: `server/mail/send/smtp.ts`: `getSmtpPort(): SmtpPort`,
  `SmtpPort.send(account, mail: OutgoingMail): Promise<SmtpResult>`,
  `OutgoingMail = {raw, envelope: {from, to[]}, messageId, summary}`.
- **C**: `server/ai/openrouter.ts`: `getLlm(): LlmPort | null`, `isAiConfigured(env?)`,
  `LlmPort = {chat(req): Promise<ChatResponse>; chatStream(req): AsyncIterable<ChatDelta>}`,
  `ChatDelta = {type: "content", text} | {type: "done", response}`.

## Env

`OPENROUTER_API_KEY`, `OPENROUTER_TRANSPORT`, `MAIL_IMAP_TRANSPORT`, `MAIL_SYNC`: in `.env.example`
and `DEPLOY_ENV_KEYS`. The two fakes are deploy errors; a missing key is a warning. `env-check.ts`
did not need changes.

## Differences from DESIGN, and choices it left open

- `ImapPort`: no `connect()` (`openImap` returns it connected); `setFlags` is `addFlags`;
  "changed since" is `fetchChanges`.
- Subject fallback for threads also requires a reply/forward prefix on one of the two subjects, so
  recurring notifications with the same subject stay separate.
- Colours: `rosa` is slightly darker than in UX.md (0.58 / 0.68), and the stamp text is dark on all
  colours in the dark theme (`ocra`, `oliva` in light too), for 4.5:1 contrast.
- Rules: a rule with no conditions matches nothing; `fromDomain` includes subdomains; single-valued
  actions take the first rule by `sortOrder`, the yes/no ones add up.
- Heuristics: `spamCertain` = `X-Spam: Yes` or score ≥ 15; `authFailed` = DMARC fail, or no DMARC
  pass with SPF fail/softfail and DKIM fail; only the topmost `Authentication-Results` counts.
- `setAccountAccess` accepts administrators too, to store their notification choice.
- Extra file `text.ts`; extra settings field `mail.presetHost` (from the prompt / UX).

## Tests

`tests/unit/mail-{domain,compose,validation,accounts,db}.test.ts`, plus one case in
`deploy-env.test.ts`.

## Known weak points

- Nothing has talked to a real or fake IMAP/SMTP/LLM server: the port types are untested contracts
  and B, C, D may need small changes (agree them with the coordinator).
- `stripQuotedText` and the thread subject fallback are heuristics over the usual Italian and English
  client formats.
