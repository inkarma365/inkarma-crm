# Report B - public pages, antibot, web uploads, customer emails

## Files
- Server: `src/server/tickets/{antibot,public,uploads,emails}.ts`.
- Pages: `src/app/tickets/{layout,page,actions}.ts(x)`, `recupera/page.tsx`, `[token]/{page,actions,not-found}.tsx`.
- Components: `src/components/tickets/public/{pow-solver,use-pow,form-bits,ticket-form,recovery-form,portal-forms,portal-conversation,footer}`.
- Tests: `tests/unit/tickets-{antibot,uploads,emails,public}.test.ts` plus kit `tests/unit/tickets-public-kit.ts` (`publicDb`, `fakeSmtp`, `solved`, `ctxFor`, `formFields`, `pngBytes`, `headerOf`).
- Additive edits in shared Posta files: `src/server/mail/send/compose.ts` (`ComposeAttachment.cid` for inline images; `ComposeInput.headers`, also reported in `summary.headers`) and `src/server/mail/send/smtp.ts` (`OutgoingMail.summary.headers`, stored in the outbox record). Needed for `Auto-Submitted`, `X-Auto-Response-Suppress`, threading.

## Exported signatures
- antibot: `issueChallenge(db,now) -> {challenge,salt,bits,iat,exp}` (object, not string), `verifyChallenge(db,challenge,nonce,now)`, `currentPowBits`, `takeSlot(db,bucket,limits,now)` (immediate transaction), `takeAutoMailSlot(db,address,now)` (3/h, 10/day), `hit`, `count`, `ipHash`, `ipBucket/emailBucket/ticketBucket`, `recordSubmission`, `loadTooHigh(db,now,{sendPush})` (>100/h, admin push once an hour), `checkEmailDomain(email,resolver?,now?,env?)`, `clearDnsCache`, `isBlocked`, `purgeAntibot(db,now)` (to be called by the worker, see below).
- uploads: `sniffType`, `sanitizeFilename`, `readUploads(files,db)`, `saveUploads(ticketId,pending)` (async), `removeUploads`, `uploadMeta`.
- emails: `sendConfirmEmail`, `sendAckEmail`, `sendResolvedEmail`, `sendRecoveryEmail`, `portalUrl`; all take `(db, ticket, {smtp?, now?, baseUrl?})` and return `{sent:true}` or `{sent:false, reason}` (`non_pronto|automatico|casella|limite|errore`).
- public: `submitTicket(db,raw,files,ctx)`, `refreshChallenge`, `loadPortal(db,token,now)`, `confirmFromPortal`, `customerReply(db,{token,body},files,ctx)`, `customerResolve`, `customerReopen`, `submitCsat(db,{token,rating,comment},ctx)`, `requestRecovery(db,raw,ctx)` (returns `{ok:true,pending}`; `pending` is the background send, tests await it). `PublicCtx = {ip, now?, smtp?, baseUrl?, dns?, sendPush?}`.

## Decisions DESIGN did not cover
- Silent drops (same answer as success): honeypot, blocked sender, 3 pending `da_confermare` tickets per address, more than 5 submissions a day per address, and confirmation mail not allowed (`limite`/`automatico`/`casella`). Real errors only for antispam, IP limits, load, DNS, upload validation, mail failure.
- Hence a given address gets at most 3 confirmation emails an hour (`takeAutoMailSlot`): a 4th submission in the hour is dropped silently even if confirmed tickets freed a pending slot.
- Validation and upload errors do not consume the challenge; errors after verification return `refresh: true`.
- Customer messages with `foreignSender` are hidden in the portal; staff messages only when their draft is `inviata`; spam is shown as «Chiusa» with no conversation.
- Portal actions confirm/resolve/reopen/csat share the `portal` bucket (10/h per ticket); replies 10/h per ticket and 20/h per IP.
- Reply with files to a ticket closed past `reopenDays`: files are saved under the old ticket, then moved with `moveTicketUploads` to the new one; the action redirects to the new token.
- Recovery sends in the background so response time does not reveal whether tickets exist.
- A failed confirmation email deletes the ticket and its files.

## Requests for other owners
- Worker/cron: call `purgeAntibot(db, now)` daily (old `ticket_rate` and `ticket_pow_used` rows).
- e2e (D): set `TICKET_DNS=fake` (only `*.invalid` rejected); assert `Cache-Control: private, no-store` on `/tickets/*` (dynamic via `connection()`, not set in `next.config.ts`); solving PoW takes seconds, wait for the enabled submit button.
- Shared `PublicFooter` text is not touched; `TicketsFooter` is the ticket one.
- The `ticket_pow_used`/`ticket_rate` tables are only written by B code.

## Weak points
- Proof-of-work is JS sha256 (A's `sha256`): ~2-5 s on slow phones at 17-19 bits, higher under load.
- Rate limits are per IP as seen by `x-forwarded-for` handling in the actions; behind a misconfigured proxy all users share one bucket.
- DNS check accepts on network errors (fail open) by design.
- UI not exercised in a browser (no dev/Playwright allowed); only unit tests and tsc/eslint.
- Unit tests solve real PoW, so `tickets-public.test.ts` takes about 25 s.

## Results
- tickets-antibot 22, tickets-uploads 16, tickets-emails 10, tickets-public 38 tests pass; full unit suite: 146 files passed, 2564 tests passed. eslint 0 errors on my files; tsc clean on my paths.
