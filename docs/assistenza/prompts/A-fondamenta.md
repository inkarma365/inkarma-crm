# Agent A — foundations of the «Assistenza» module (runs alone, before everyone else)

Read `docs/assistenza/prompts/_comune.md` first and follow it. You run alone: after you, three agents
work in parallel on top of what you leave (B public pages + anti-bot + customer emails, C email intake +
replies + AI + worker, D staff desk + settings UI). **Your types, tables and function signatures are
their contract**: keep them simple, typed, documented (JSDoc) and listed in your report.

## You own

- `src/db/schema.ts` (append the new tables; the only change to an existing table is the new
  `mail_draft.ticketId` column + index), `drizzle/<new migration>/**`
- `src/domain/tickets/**` (new, pure)
- `src/domain/defaults.ts`, `src/domain/settings-validation.ts`, `src/server/settings.ts` (only the new
  `tickets` block)
- `src/server/tickets/core.ts`, `src/server/tickets/files.ts` (new)
- `src/lib/sha256.ts` (new, pure JS SHA-256 for the browser)
- noindex: `src/app/robots.ts` (new), `next.config.ts` (headers), `src/app/layout.tsx` (metadata only)
- `src/lib/public-paths.ts` (public path + 9 MB cap for `/tickets`)
- `src/lib/deploy-env.ts`, `src/lib/env-check.ts` if needed, `.env.example` (`TICKET_WORKER`, `TICKET_DNS`)
- `tests/unit/tickets-*.test.ts` you create, and updates to `tests/unit/public-paths.test.ts` /
  `tests/unit/deploy-env.test.ts` for your changes

## Steps

1. **Schema** — every table and column of DESIGN «Dati» (including `ackSentAt`, `resolvedNoticeAt`,
   `noticeAttempts`), enums as `as const` arrays from `src/domain/tickets/types.ts`, FKs and `onDelete`
   as stated, unique constraints (partial unique for nullable `mailMessageId`/`mailDraftId` is fine as a
   plain unique index: SQLite allows many NULLs), indexes. Then
   `npx drizzle-kit generate --name assistenza`, read the SQL (it must contain ONLY your changes — if
   drizzle also emits changes for other tables, stop and report instead of editing them), then append
   the FTS5 table `ticket_message_fts` and its triggers at the end exactly like the `mail_message_fts`
   block in `drizzle/20261208112021_posta/migration.sql`. Test: the migration applies with
   `createTestDb()`, FTS insert/match/delete round-trip with accents.
2. **Domain** (`src/domain/tickets/`, pure, fully tested):
   - `types.ts`: all enums, Italian labels (staff and customer variants, see DESIGN «Enum ed etichette»
     and «Parte pubblica»), category hints for the form, `TicketTriage`, `TicketUpload`,
     `TicketSettings` type.
   - `code.ts`: `ticketCode(number)`, `ticketTag(number)` (`[T-1000]`), `parseTicketTag(subject)`,
     `parseTicketCode("T-1000")`, `ticketSubject(number, subject)` (`Re: [T-1000] …`, no double tag/Re).
   - `status.ts`: `canTransition`, `nextStatusOnCustomerMessage`, `isActive`, the timestamp effects of a
     transition (pure: given ticket + to + now → patch).
   - `sla.ts`: everything in DESIGN «SLA in orario lavorativo» incl. Italian holidays and Easter Monday,
     DST-correct (Europe/Rome), `slaState`, `promiseText(dueAt, now)` («entro oggi alle 17:00», «entro
     domani alle 12:00», «entro lunedì alle 10:00», «entro il 12 gennaio»).
   - `match.ts`: `matchTicket(candidates)` pure over pre-fetched data (tag, references, thread),
     `isForeignSender`, `normalizeSubjectForDuplicates`, `subjectSimilarity` (Jaccard), `ftsQuery(text)`
     (safe FTS5 query: only alphanumeric terms, quoted, stopwords it/en removed, max 12 terms, OR).
   - `pow.ts`: `leadingZeroBits(bytes)`, `checkPow(salt, nonce, bits, sha256)` — the HMAC/sign part lives
     server-side in B, but put the **challenge payload type and encoding/decoding** here.
   - `text.ts`: `maskEmail`, `countLinks`, `hasMarkupLinks`, `normalizeDomain` (from a URL or host),
     `fillCanned(body, vars)`, `isAutomatedAddress(addr)` (no-reply, noreply, mailer-daemon, postmaster,
     bounce*), `linkify` tokens for safe rendering (array of `{text}|{href,text}` with only http(s)).
   - `validation.ts`: zod schemas shared by client and server: public form (DESIGN «/tickets» limits),
     portal reply, CSAT, recovery, staff field patch, note, canned response, block, `tickets` settings.
3. **Settings**: `tickets` block (DESIGN «Impostazioni») in `DEFAULT_SETTINGS`, validation (strict), patch
   in `src/server/settings.ts`. When `emailIntake` turns on or `accountId` changes, `intakeSince` is set to
   now by the server patch (not by the client).
4. **Core** (`src/server/tickets/core.ts`) — the shared service. Signatures (adapt names only if you
   must, and report):
   ```ts
   type TicketRow = typeof ticket.$inferSelect;
   type TicketActor = { kind: "staff" | "cliente" | "sistema" | "ai"; userId?: string | null };
   function ticketConfig(db): { settings: TicketSettings; account: MailAccountRow | null; ready: boolean } // ready = enabled && account exists && account.enabled
   function canUseTickets(db, user: MailUser): boolean          // canAccessAccount on the support mailbox (admins always)
   function assertTicketStaff(db, user: MailUser): void         // UserError «Non hai accesso all'assistenza»
   function ticketStaffIds(db): string[]                        // mailNotifyUserIds of the support mailbox
   function findTicket(db, idOrCode: string): TicketRow | null  // id or "T-1000", follows nothing
   function resolveMerged(db, t: TicketRow): TicketRow          // follows mergedIntoId (max 10 hops)
   function newPublicToken(): string                            // 43 chars base64url
   function isTicketToken(s: string): boolean
   function createTicket(db, input: CreateTicketInput, opts?: { now?: Date }): { ticket: TicketRow; message: TicketMessageRow }
     // one transaction: number, token, ticket, first `cliente` message, event `creato`;
     // input.status "da_confermare" (web) or "nuovo" (email); "nuovo" also runs activation (below)
   function confirmTicket(db, ticketId, opts?): TicketRow | null // da_confermare → nuovo + activation; null if not da_confermare
   function addCustomerMessage(db, ticketId, msg: CustomerMessageInput, opts?): { ticket: TicketRow; message: TicketMessageRow; createdNew: boolean }
     // nextStatusOnCustomerMessage, waiting pause, reopen (resolvedNoticeAt = null), or a NEW ticket with
     // previousTicketId when closed for more than reopenDays; lastCustomerAt
   function setStatus(db, ticketId, to: TicketStatus, actor: TicketActor, opts?): TicketRow
     // canTransition, timestamps, waiting pause/unpause shift of resolutionDueAt, events;
     // actor cliente → resolvedNoticeAt = now (no email); spam → no notice
   function setPriority(db, ticketId, p, actor, opts?), setCategory(...), assignTicket(db, ticketId, userId | null, actor, opts?)
     // staff actor sets the *Locked flags; SLA recompute per DESIGN; events
   function recordEvent(db, ticketId, type, actor, data?, opts?): void
   function notifyTicket(db, notice: TicketNotice, deps?: { sendPush?: SendPush }): Promise<void>
     // DESIGN «Notifiche»; never throws (logs); TicketNotice = { kind: "nuovo"|"messaggio"|"urgente"|"sla_rischio"|"sla_scaduto"|"assegnato"; ticketId; byUserId? }
   ```
   Activation (`nuovo`, inside `createTicket`/`confirmTicket`): `confirmedAt` (web), SLA due dates,
   customer match (`getCustomerContext` + the web domain field), assignment rule (only users with
   access), duplicate check, `aiStatus = da_fare` if AI triage is on (else `saltato`), event
   `confermato`. Push notifications are NOT sent inside the transaction: return enough for the caller,
   and export `activationNotices(ticket): TicketNotice[]`, or call `notifyTicket` after commit with
   `void` — choose one, document it. Emails are NOT sent by core (B/C do it).
5. **Files** (`src/server/tickets/files.ts`): `ticketUploadsDir(ticketId)`, `ticketUploadPath(ticketId,
   fileId)`, `deleteTicketUploads(ticketId)`, `moveTicketUploads(fromId, toId, fileIds)`,
   `ticketUploadsTotalBytes(db)` (sum from `ticket_message.attachments`), under `${DATA_DIR}` like
   `src/server/mail/send/files.ts`. Ids validated (uuid) before touching the disk.
6. **`src/lib/sha256.ts`**: pure JS SHA-256 over a UTF-8 string → `Uint8Array` (32), no Node APIs,
   fast enough (~1 M hashes/s on desktop); unit test against `node:crypto` for many random inputs,
   including multi-block and non-ASCII.
7. **noindex**: DESIGN «Noindex su tutto il dominio». Keep the existing `/s/` and `/firma/` header
   blocks. Unit test reading the exported config (`nextConfig.headers()`).
8. **Proxy / public paths**: `/tickets` (exact and children) public; POST cap 9 MB for `/tickets/*`
   (constant `TICKET_POST_MAX`), Content-Length still mandatory. Update `tests/unit/public-paths.test.ts`.
9. **Env**: `TICKET_WORKER=off`, `TICKET_DNS=fake` (refused in production by the deploy check like
   `PLACES_TRANSPORT=fake`), `.env.example` comments.

## Tests (at least)

`tests/unit/tickets-domain.test.ts` (code, status, match, text, validation),
`tests/unit/tickets-sla.test.ts` (business hours, weekends, holidays 2026–2028 incl. Easter Monday
2026-04-06 / 2027-03-29 / 2028-04-17, DST change days, pause shift, 24x7, slaState, promiseText),
`tests/unit/tickets-core.test.ts` (create web/email, confirm, activation effects, customer message
transitions incl. reopen and new ticket after reopenDays, setStatus timestamps and pause, locked fields,
assignment only to users with access, duplicates), `tests/unit/tickets-sha256.test.ts`,
`tests/unit/tickets-migration.test.ts` (FTS), noindex config test.

Report: `docs/assistenza/reports/A.md` with every exported signature (copy them), the migration name,
and anything B/C/D must know.
