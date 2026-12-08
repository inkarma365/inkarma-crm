# Agent B — public pages, anti-bot, web uploads, customer emails

Read `docs/assistenza/prompts/_comune.md` and `docs/assistenza/reports/A.md` first. You run in parallel
with C (email intake, replies, AI, worker) and D (staff desk, settings UI). C imports your email
functions; their signatures below are the contract.

## You own

- `src/server/tickets/antibot.ts`, `src/server/tickets/public.ts`, `src/server/tickets/uploads.ts`,
  `src/server/tickets/emails.ts` (new)
- `src/app/tickets/**` (new: `page.tsx` form, `layout.tsx` if useful, `actions.ts`, `recupera/`,
  `[token]/` portal with `not-found.tsx`)
- `src/components/tickets/public/**` (new)
- `tests/unit/tickets-antibot.test.ts`, `tests/unit/tickets-public.test.ts`,
  `tests/unit/tickets-uploads.test.ts`, `tests/unit/tickets-emails.test.ts`

## What to build (DESIGN «Parte pubblica», «Antibot», «Allegati dal web», «Email ai clienti»)

1. **antibot.ts**: HMAC keys derived from `BETTER_AUTH_SECRET` per label (copy the pattern of
   `oauth-state.ts`: production without secret throws, dev fallback); `issueChallenge(db, now)` (bits
   from settings + load), `verifyChallenge(db, challenge, nonce, now)` (signature with `timingSafeEqual`,
   exp, ≥ 3 s since iat, bits ≥ current minimum, hash, single use via `ticket_pow_used`); rate limits on
   `ticket_rate` (`hit(db, bucket, now)`, `count(db, bucket, sinceMs, now)`, `takeSlot(db, bucket,
   limits[], now): boolean` — count-then-insert inside one synchronous transaction); `ipBucket`,
   `emailBucket` (HMAC'd keys); `checkEmailDomain(email, resolver?)` (MX then A/AAAA, 3 s timeout,
   cache 1 h, network errors accept; `TICKET_DNS=fake` resolver); `isBlocked(db, email)` (email or
   domain in `ticket_block`); `takeAutoMailSlot(db, address, now)` (3/hour, 10/day);
   `loadTooHigh(db, now)` (>100/h) with a once-per-hour admin push.
2. **uploads.ts**: `readUploads(files: File[], db): Promise<{ uploads: PendingUpload[]; error?: string;
   droppedForQuota?: boolean }>` (validate count/size, sniff type from bytes: PNG, JPEG, GIF, WEBP, PDF;
   sanitize names), `saveUploads(ticketId, pending): TicketUpload[]` (temp file + rename, uses A's
   `ticketUploadPath`). Never buffer more than the declared limits.
3. **emails.ts** — the contract for C:
   ```ts
   type TicketMailDeps = { smtp?: SmtpPort; now?: Date; baseUrl?: string };
   type TicketMailResult = { sent: true } | { sent: false; reason: "limite" | "automatico" | "casella" | "non_pronto" | "errore"; error?: string };
   function portalUrl(ticket: Pick<TicketRow, "publicToken">, baseUrl?: string): string
   function sendConfirmEmail(db, ticket: TicketRow, deps?): Promise<TicketMailResult>
   function sendAckEmail(db, ticket: TicketRow, deps?): Promise<TicketMailResult>      // C's worker calls it
   function sendResolvedEmail(db, ticket: TicketRow, deps?): Promise<TicketMailResult> // C's worker calls it
   function sendRecoveryEmail(db, email: string, tickets: TicketRow[], deps?): Promise<TicketMailResult>
   ```
   From the support mailbox (`getAccountCredentials` + `getSmtpPort()` / `deps.smtp`, compose with
   `composeMail` of `src/server/mail/send/compose.ts`, look with `composeEmail` + `brandWithLogo` + logo
   CID like `src/server/email/send.ts`). Headers `Auto-Submitted` (+ `X-Auto-Response-Suppress: All`)
   as in DESIGN; ack for email-channel tickets threads with `In-Reply-To`/`References` of the customer's
   first email (`ticket_message.emailMessageId`). If `composeMail`/`OutgoingMail` cannot carry extra
   headers, extend them **additively** (optional field, default unchanged) and say so in your report.
   Guards: never to the CRM's own mailboxes or automated addresses; `takeAutoMailSlot`. Record events
   `email_inviata` / `email_errore` on the ticket (not for recovery). Errors cleaned of credentials.
   Plain-text and HTML; «Lei»; subject with `[T-n]`. Promise text from A's `promiseText`.
4. **public.ts** — the flows, called by the server actions (pure of Next APIs: they take `ip`, `now`,
   deps as arguments):
   `submitTicket(db, input, ctx)` → always returns `{ ok: true, maskedEmail }` for silent drops (honeypot,
   blocked, too many pending), `{ ok: false, fieldErrors | error }` for real validation errors (incl.
   DNS, links, «troppe richieste»), creates the `da_confermare` ticket + uploads + confirmation email
   (failed email → error message of DESIGN and the ticket is deleted with its files);
   `loadPortal(db, token, now)` → a **customer-safe view** type (explicit fields only — never spread a
   row), `confirmFromPortal`, `customerReply` (uploads, rate limits, A's `addCustomerMessage`, push via
   `notifyTicket`), `customerResolve`, `customerReopen` (within reopenDays), `submitCsat` (once; 1–5;
   comment ≤ 1000; only risolto/chiuso), `requestRecovery(db, email, ctx)` (identical answer always).
5. **Pages** (DESIGN «Parte pubblica», «Lei», `PublicShell`, mobile-first, dark mode, accessible labels,
   errors linked with `aria-describedby`): `/tickets` form with the PoW client component (chunked loop on
   the main thread using A's `src/lib/sha256.ts`; button states; auto-refresh of an expired challenge via
   `refreshChallengeAction`), success panel in place, `<noscript>`; `/tickets/recupera`;
   `/tickets/[token]` portal (confirm button POST, conversation as text with A's `linkify`, reply form,
   resolve/reopen, CSAT with `?voto=n` preselect). `generateMetadata` with noindex + no-referrer; set
   `Cache-Control: private, no-store` on token pages (route segment config / `headers()` — check the
   Next docs in `node_modules/next/dist/docs/`). Server actions re-read the token from the form, validate
   with A's zod schemas, use `clientIp(await headers())`, return Italian messages via `userMessage`.
   Disabled service page when `ticketConfig(db).ready` is false.

## Tests

Challenge sign/verify/expiry/3 s/bits/single use (two processes = two verifications of the same
challenge, the second fails); rate limits and IP-unknown; honeypot silent success; blocked silent;
3 pending → silent, no email; DNS fake; links limit; upload sniffing (a `.png` that is HTML is refused),
size/count/quota; full flow with outbox SMTP: submit → confirm email in outbox (link with token) →
confirm → `nuovo` → customer reply → resolve → CSAT once; portal view never contains notes, drafts not
sent, staff emails/surnames; recovery identical answers + email only when tickets exist; emails never
to own mailboxes/no-reply; headers present.

Report: `docs/assistenza/reports/B.md`.
