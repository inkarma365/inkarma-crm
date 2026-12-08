# Agent A — foundations of the «Posta» module (runs alone, before everyone else)

Read `docs/posta/prompts/_comune.md` first and follow it. You run alone: after you, three agents work
in parallel on top of what you leave (B sync and reading, C AI, D sending/approval/unsubscribe/rules),
then three UI agents. **Your types, table definitions and function signatures are their contract**:
keep them simple, typed, and documented in your report.

## You own

- `package.json` / `package-lock.json` (only the four new dependencies of DESIGN «Dipendenze nuove»
  plus `@types/sanitize-html`; install with exact versions ≥ 14 days old)
- `src/db/schema.ts` (append the new tables; don't change existing ones), `drizzle/<new migration>/**`
- `src/domain/mail/**` (new), `src/domain/defaults.ts`, `src/domain/settings-validation.ts`,
  `src/server/settings.ts` (only the new `ai` and `mail` blocks)
- `src/server/mail/accounts.ts`, `src/server/mail/access.ts` (new)
- stubs (see step 6): `src/server/mail/imap/types.ts`, `src/server/mail/imap/index.ts`,
  `src/server/mail/send/smtp.ts`, `src/server/ai/openrouter.ts`, `src/server/mail/events.ts`
- `src/lib/env-check.ts`, `src/lib/deploy-env.ts` (new env vars), `.env.example`
- `tests/unit/mail-*.test.ts` that you create

## Steps

1. **Dependencies.** Install `imapflow`, `sanitize-html`, `html-to-text`, `fflate` and dev
   `@types/sanitize-html` (check `@types/html-to-text` too if `html-to-text` has no types). Exact
   versions, each published ≥ 14 days before today (check `npm view <pkg> time --json`). Confirm none
   ships a native `.node` file (`find node_modules/<pkg> -name "*.node"`).
2. **Schema** (`src/db/schema.ts`): every table of DESIGN «Dati» with the exact columns, enums (as
   `as const` arrays exported from `src/domain/mail/types.ts` and imported by the schema, like
   `STATUSES`), FKs (`onDelete` as stated), unique constraints and indexes. Booleans as
   `integer({ mode: "boolean" })`, timestamps with the `ts()` helper, JSON with `json<T>()`.
   Then `npx drizzle-kit generate --name posta`. Read the SQL. Append by hand, at the end of the
   generated `migration.sql`, the FTS5 table `mail_message_fts` and its three triggers (DESIGN
   «Ricerca»), using drizzle's statement separator (`--> statement-breakpoint`) exactly like the rest of
   the file. First verify in a throwaway script that Node 22's SQLite supports
   `contentless_delete=1`; if not, use a normal FTS5 table with its own content and say so in the report.
   The migration must apply on a database built by all earlier migrations: `createTestDb()` in a test
   + an FTS insert/match/delete round-trip test (accents: `perche` matches `perché`).
3. **Domain** (`src/domain/mail/`, pure, no I/O, fully unit-tested):
   - `types.ts`: enums and TS types for everything in DESIGN (categories, priorities 0–3 with Italian
     labels `PRIORITY_LABELS`, `CATEGORY_LABELS`, draft statuses, subscription statuses, rule
     conditions/actions, `Triage`, `DraftOut`, `Address = { name: string; address: string }`,
     `AttachmentMeta`, `SyncState`, views `MAIL_VIEWS` with Italian labels and URL slugs:
     `arrivo` (Tutte le caselle), `approvare`, `importanti`, `rispondere`, `attesa`, `stella`,
     `rimandate`, `newsletter`, `spam`).
   - `colors.ts`: `MAILBOX_COLORS` from UX.md (key, label, light/dark oklch, text colour) and
     **static** Tailwind class maps (e.g. `STAMP_BG: Record<MailboxColor, string>` using arbitrary
     values like `bg-[oklch(0.55_0.15_270)] dark:bg-[oklch(0.65_0.15_270)]`), `defaultMonogram(name)`
     («Amministrazione» → «Am», «Domini e hosting» → «Dh»: first letter upper + next letter of the
     second word if any, else second letter, lower).
   - `addresses.ts`: parse/format/normalize addresses, dedupe, `domainOf`, display name fallback.
   - `thread.ts`: `normalizeSubject`, `pickThreadId(knownByMessageId, inReplyTo, references)` and the
     subject fallback rule of DESIGN «Thread» as a pure function over candidates.
   - `unsubscribe.ts`: `parseListUnsubscribe(header, postHeader) → { oneClickUrl?, httpUrl?, mailto? }`
     (RFC 2369 + RFC 8058; `mailto:` with `subject`/`body` query; ignore non-https http URLs for
     one-click but keep them as `httpUrl`; ignore garbage).
   - `heuristics.ts`: `heuristicSignals(headers) → { isBulk, isAutomated, spamCertain, authFailed,
     spamScore, notes: string[] }` from the headers listed in DESIGN «Sincronizzazione» and «Smistamento».
     Parse Rspamd `X-Spamd-Result` / `X-Rspamd-Score` / `X-Spam`, and `Authentication-Results`
     (spf/dkim/dmarc results).
   - `rules.ts`: `matchRules(rules, message) → { matched: Rule[], actions: MergedActions }` per DESIGN
     «Regole» (AND conditions, case-insensitive, first move wins).
   - `outgoing.ts`: `renderOutgoing(body, signature) → { text, html }` per DESIGN «Composizione»
     (escape everything; only paragraphs, line breaks, `**bold**`, `*italic*`, `- ` lists, bare
     https links and `[text](https://…)`; `javascript:` and other schemes stay plain text) and
     `quoteForReply(original: { fromName, fromAddress, date, bodyText }) → string` («Il giorno
     <data Roma> <nome> <<indirizzo>> ha scritto:» + `> ` lines).
   - `search-query.ts`: parse the search operators of UX.md «Lista» into a typed filter + free text
     (quoted phrases, Italian operator names, unknown operators kept as text).
   - `validation.ts`: zod schemas for account create/update (hosts without scheme/port/path, ports
     1–65535, `syncDays` 7–365, purpose ≤ 2000, tone ≤ 500, signature ≤ 2000, color in palette,
     monogram 1–2 chars, model slugs `^[a-z0-9~][\w.-]*\/[\w.:-]+$` or null), rule, KB doc, skill
     (name slug ≤ 64, description ≤ 1024), draft (addresses, subject ≤ 998, body ≤ 100 KB), draft
     generate request. Italian messages.
4. **Settings:** `ai` and `mail` blocks with the defaults of DESIGN «Impostazioni», validation and
   patching like the `health` block. `ai.baseInstructions` default: write it (Italian, ~15 lines) from
   DESIGN «Bozze AI» point 1. Add `mail.presetHost: ""` (UX.md accounts wizard preset). A stored
   settings JSON without these blocks must still load (defaults merged).
5. **Accounts and access** (`src/server/mail/accounts.ts`, `access.ts`):
   - `accessibleAccountIds(db, user) → string[]` (admin: all; user: rows in `mail_account_access`);
     `assertAccountAccess(db, user, accountId)` throws `UserError("Casella non trovata")` (never reveal
     that it exists); `canManageMail(user)` = admin.
   - `listAccounts(db, user)` (public shape **without** `passwordEnc`), `getAccount(db, user, id)`,
     `createAccount(db, admin, input)`, `updateAccount(db, admin, id, patch)` (password optional:
     empty = keep), `deleteAccount(db, admin, id)` (DB only, cascades), `setAccountAccess(db, admin,
     accountId, userIds, notify map)`, `reorderAccounts`, and server-only
     `getAccountCredentials(db, id) → { …, password }` (decrypt with aad `mail_account:<id>`; never
     exported to client code — put it in a file that imports `server-only` if the project uses it,
     otherwise name it clearly and document).
   - Tests: encryption round-trip, wrong aad fails, user without access gets «Casella non trovata»,
     list never contains `passwordEnc`.
6. **Ports and stubs** — the entry points the parallel agents fill. Write the **types fully** and the
   implementations as stubs that throw `new Error("not implemented: <name>")`, so imports compile:
   - `src/server/mail/imap/types.ts`: `ImapPort` (DESIGN «Porte», with precise parameter/return types:
     `ImapFolderInfo`, `ImapHeaderMessage` with envelope, flags, size, `bodyStructure` summary
     (text/html part ids, attachments list), selected raw headers, `modseq`), `ImapEvents`.
     `src/server/mail/imap/index.ts`: `openImap(account: AccountCredentials): Promise<ImapPort>`
     (stub; B implements, choosing real/fake from `MAIL_IMAP_TRANSPORT`).
   - `src/server/mail/send/smtp.ts`: `SmtpPort` type + `getSmtpPort(): SmtpPort` stub (D implements).
   - `src/server/ai/openrouter.ts`: `LlmPort`, `ChatRequest` (messages with `cache_control` parts,
     `response_format` json_schema, `tools`, `tool_choice`, `provider`, `usage`), `ChatResponse`
     (content, tool calls, usage `{ promptTokens, completionTokens, cachedTokens, costUsd }`),
     `ChatDelta`; `getLlm(): LlmPort | null` stub (null without `OPENROUTER_API_KEY` and not fake)
     (C implements).
   - `src/server/mail/events.ts`: the in-process event bus of DESIGN «Tempo reale» — implement it
     fully (it is tiny): `publishMailEvent(e)`, `subscribeMailEvents(listener) → unsubscribe`, stored
     on `globalThis` so route bundles and the worker share it.
7. **Env:** `.env.example` documents `OPENROUTER_API_KEY`, `OPENROUTER_TRANSPORT`,
   `MAIL_IMAP_TRANSPORT`, `MAIL_SYNC` (style of the existing comments, English). `deploy-env.ts`:
   add the keys to `DEPLOY_ENV_KEYS`; `OPENROUTER_TRANSPORT=fake` and `MAIL_IMAP_TRANSPORT=fake` are
   errors like `PLACES_TRANSPORT=fake`; missing `OPENROUTER_API_KEY` is a warning («assistente AI della
   posta spento»). Update their tests.

## Report

`docs/posta/reports/A.md`: the table list with column names as in the code, every exported type and
function with its signature (B, C, D and the UI agents code against them), the migration folder
name, the FTS decision, dependency versions, anything you changed from DESIGN and why.
