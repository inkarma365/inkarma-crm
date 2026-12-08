# Report E - integration, e2e, docs

## Verified known issues
- `mailparser` import in `tickets-emails.test.ts` and the tsc errors in `tickets-public-kit.ts`: already gone when I started (a B/D follow-up fixed them); `npx tsc --noEmit` is clean for the whole repo.
- `privacyUrl`: the `company.privacyUrl` key belongs to the quote/preventivo work (defaults, company-form, shell, quote-link), not to tickets. Tickets have their own `tickets.privacyUrl` in the `tickets` block. The tsc/i18n-catalog errors it caused were transient (labels.ts catch-up by the i18n agent); both are green now.
- `quote.test.ts` / `quote-link.test.ts` / `signature.test.ts` / `todo.test.ts` / `tickets-antibot` timeouts: not caused by the module. The machine load average was 20-35 (other sessions); with `--maxWorkers=4` only the in-progress quote money-format tests failed, and they passed on the next run. Fix for the timing family: `vitest.config.ts` `testTimeout: 30_000` (PoW solving and route graph imports exceed 5 s under load).
- `tickets-sha256.test.ts`: speed test made robust (best of three rounds, 20k hashes/s floor, only catches accidental O(n^2)). No code made slower.
- `purgeAntibot(db, now)`: C's worker had an inline copy of the same deletes. Now `runTicketMaintenance` calls `purgeAntibot` (it returns the number of rows removed); the inline copy and the unused `RATE_RETENTION_DAYS` are gone.
- Posta `?m=<id>`: verified, `mail-client.tsx` reads `m` (also used by Posta's own notifications). «Apri nella Posta» is right.
- `intakeSince` end to end: the settings UI sends the whole block, `prepareTicketsPatch` (`src/server/settings.ts`) sets it to now when `emailIntake` turns on or the mailbox changes; covered by `tickets-core.test.ts` and exercised by the e2e (enable + mailbox in one save).
- `staff-reply.ts` vs `replies.ts`: `staff-reply.ts` is only a DTO mapper that calls `stripReplyFooter`/`ticketReplyFooter` from `replies.ts`; no duplicated logic.

## Real bugs found by the e2e (fixed)
- Desk header: the four `Select` triggers (Stato, Priorita, Categoria, Assegnata a) had no accessible name (axe critical `button-name`): added `aria-label` in `src/components/tickets/staff/ticket-header.tsx`.
- Composer tabs: `TabsTrigger` had `aria-controls` pointing to panels that do not exist (axe critical `aria-valid-attr-value`): `aria-controls={undefined}` in `composer.tsx`.

## Files touched by me
`src/server/tickets/{antibot,worker}.ts`, `src/components/tickets/staff/{ticket-header,composer}.tsx`, `tests/unit/tickets-sha256.test.ts`, `vitest.config.ts`, `playwright.config.ts` (`TICKET_DNS: "fake"`), `tests/e2e/tickets.spec.ts` (new), `src/domain/news.ts` (n. 12) and `src/i18n/news-hr.ts` (Croatian text of n. 12, needed by `i18n-news.test.ts`), `CHANGELOG.md`, `docs/deploy.md` (section «Assistenza (ticket)»).

## Results
- `npx tsc --noEmit`: 0 errors.
- eslint on all module files plus changed config/test files: 0 errors, 3 warnings (the destructure-to-omit `_p/_u/_o` in `core.ts`, A's pattern).
- `npx vitest run --maxWorkers=4`: 149 files passed, 1 skipped; 2601 tests passed, 4 skipped, 0 failed.
- `npm run build`: succeeded (about 1m46s); routes `/tickets`, `/tickets/[token]`, `/tickets/recupera`, `/robots.txt` present.
- E2E (`LD_LIBRARY_PATH=$HOME/.local/pw-libs/root/usr/lib/x86_64-linux-gnu`, `E2E_PORT=3150` because another session uses 3100/3198, `--project=desktop`): `tickets.spec.ts` 6/6 passed (about 50 s): mailbox + enable from the settings UI; `X-Robots-Tag` on `/login` and `/tickets`, `robots.txt`, `Cache-Control: no-store` on `/tickets`; public form with PoW, confirmation link read from the outbox, portal confirm; staff finds the ticket, replies, outbox gets the reply with `[T-n]` and portal link after the undo window; customer replies from the portal, resolves, votes (5/5 + comment, visible on the desk); axe light and dark on `/tickets`, portal, desk list and desk ticket; 360 px with no horizontal scroll on form, portal, desk list and ticket. `a11y.spec.ts` 3/3 passed.

## Open issues
- `public.spec.ts` fails 4 of 5 tests: not the tickets module. Its `publicLink` helper looks for `/s/<token>` in the quote email, but the quote email now links `/preventivo-<token>` (preventivo link work, uncommitted). The spec belongs to that module and needs updating there.
- `quote.test.ts` money-format assertions (`305,00 € IVA inclusa`, non-breaking-space formatting) failed once under the other agent's in-progress quote work and passed later; watch it.
- Only the desktop project ran (no WebKit), per the machine note. Mobile is covered only by the 360 px viewport checks.
- Weak points inherited from B/C/D remain: PoW in JS sha256 can take seconds on slow phones; Posta does not persist `Auto-Submitted`; the 4th confirmation email per address per hour is dropped silently.
