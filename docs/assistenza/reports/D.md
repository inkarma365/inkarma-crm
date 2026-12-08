# Report D - staff desk, settings UI, integrations

## Files
Added:
- `src/server/tickets/staff.ts` (all desk reads/writes), `src/server/tickets/staff-reply.ts` (composer DTO `ReplyDraftDto`, `toReplyDraft`)
- `src/app/(app)/assistenza/{page.tsx,loading.tsx,actions.ts,[code]/page.tsx}`
- `src/app/(app)/impostazioni/assistenza/{page.tsx,actions.ts}`
- `src/app/api/assistenza/allegati/[ticketId]/[fileId]/route.ts`, `src/app/api/assistenza/conteggio/route.ts` (nav badge)
- `src/components/tickets/staff/`: `format.ts`, `chips.tsx`, `auto-refresh.tsx`, `ticket-list.tsx`, `ticket-header.tsx`, `conversation.tsx`, `composer.tsx`, `side-panel.tsx`, `settings-editor.tsx`
- `src/components/shell/ticket-badge.tsx`, `src/components/today/tickets-card.tsx`, `src/components/customer/tickets-card.tsx`
- Tests: `tests/unit/tickets-staff.test.ts` (32), `tests/unit/tickets-attachments-route.test.ts` (9)

Changed (small, additive): `src/components/shell/{nav-items.ts,app-sidebar.tsx,bottom-nav.tsx,search-command.tsx}`, `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx`, `src/app/(app)/clienti/[id]/page.tsx`, `src/components/settings/settings-nav.tsx`, `src/app/api/search/route.ts`, `src/server/search.ts` (type `SearchTicket`, optional `tickets` in `SearchResult`).

## Exported signatures others use
`staff.ts`: `listTickets/ticketViewCounts`, `getTicketDetail`, `updateTicketFields` (returns `{ticket, notices}`; caller sends `notifyTicket`), `changeTicketStatus`, `addNote`, `async mergeTickets`, `markSpam/notSpam`, `bulkUpdate`, `badgeCount`, `todayTickets`, `customerTickets`, `searchTickets`, `createTicketTask`, canned/blocks CRUD, `findTicketUpload`, `PUBLIC_MAIL_DOMAINS`. `ShellFeatures` + `visibleNav` in `nav-items.ts` (`NavItem.requires`).
Custom DOM event `assistenza:inserisci` (detail: string) appends text to the reply composer.

## Decisions DESIGN did not cover
- «Da gestire» = status `nuovo` OR (active AND customer wrote last). SLA filter computed in memory (max 2000 rows). `da_confermare` view is admin-only.
- Merge chains resolve to the final target; open drafts of the source are discarded; uploads moved with `moveTicketUploads`.
- Operators can block an email address but not a domain (admin only); public mail domains are never blockable.
- The reply draft is created lazily when the person starts writing (no empty drafts in Posta). The portal footer is read-only and re-added on every save. When a reply is scheduled/sending/failed the composer is locked and the conversation shows Annulla/Riprova.
- Composer ignores new server props after mount, except when it is still empty (auto-draft arriving), so the 30 s `router.refresh()` never takes text away.
- Nav: the item sits in `MAIN_NAV` after Posta; on mobile the bottom bar has 5 items + the FAB. Badge starts from the layout and is re-read every 60 s via `/api/assistenza/conteggio`.
- `bulkUpdate` per-id failures are reported, others proceed; max 200 ids.

## Requested changes in files I don't own
- Integration: reconcile with C if `openReplyDraft`/`generateTicketDraft` signatures change (I code against the files present now; tsc is clean against them).
- `createTicketTask` depends on `addTask` (tasks module) refusing tasks on closed projects; I fall back to a free task.

## Unfinished / weak
- No component or browser tests (no Playwright by instruction): the composer, list and settings UIs are type-checked and linted only, not exercised in a browser.
- «Apri nella Posta» links to `/posta?m=<id>`; I did not verify that the Posta screen honours `m`.
- PDF inline view under the `sandbox` CSP may be blocked by some browsers (it falls back to download).
- Nav badge can be up to 60 s stale outside the desk.
- Sticky send bar on mobile uses the bottom-nav height (3.5rem) as a constant.

## Checks
- tsc: clean on all my paths (remaining errors are `tests/unit/tickets-emails.test.ts` and `tests/unit/tickets-public-kit.ts`, B's).
- eslint: clean on all my files.
- vitest: my two files pass (41 tests). Full run: 4 failing files not mine: `i18n-catalog` (`privacyUrl` company key), `quote.test.ts`, `quote-link.test.ts` (quote work in progress by others). `tickets-attachments-route` passes alone and now has a 30 s timeout because its first test imports the whole route graph under parallel load.
