# Report A - foundations

Migration: `drizzle/20261208123009_assistenza` (drizzle output contained only my changes; FTS5 table `ticket_message_fts` + ai/au/ad triggers appended by hand, body only, `unicode61 remove_diacritics 2`, contentless_delete).

## Files
- Schema: `src/db/schema.ts` (tables `ticket`, `ticketMessage`, `ticketEvent`, `ticketMailLink`, `ticketCanned`, `ticketBlock`, `ticketRate`, `ticketPowUsed`; `mail_draft.ticketId` + `mail_draft_ticketId_idx`).
- Domain (pure): `src/domain/tickets/{types,code,status,sla,match,pow,text,validation}.ts`.
- Settings: `src/domain/defaults.ts` (`tickets: TicketSettings`), `src/domain/settings-validation.ts` (`ticketSettingsSchema`, strict), `src/server/settings.ts` (`tickets` patch; `updateSettings(db, patch, now = new Date())`).
- Server: `src/server/tickets/core.ts`, `src/server/tickets/files.ts`.
- `src/lib/sha256.ts`, `src/lib/public-paths.ts`, `src/lib/deploy-env.ts`, `.env.example`, `next.config.ts`, `src/app/layout.tsx`, `src/app/robots.ts`.
- Tests: `tests/unit/tickets-{kit,sha256,sla,domain,migration,noindex,core,files}`, updated `public-paths.test.ts`, `deploy-env.test.ts`.

## Exported signatures
core.ts: `ticketConfig(db)`, `canUseTickets(db,user)` (admins always true), `assertTicketStaff`, `ticketStaffIds`, `findTicket(db,idOrCode)`, `resolveMerged`, `newPublicToken`, `isTicketToken`, `recordEvent(db,ticketId,type,actor,data?,opts?)`, `createTicket(db,CreateTicketInput,{now})`, `confirmTicket(db,id,opts?)` (atomic; null if not da_confermare), `addCustomerMessage(db,id,msg,opts?)`, `setStatus`, `setPriority`, `setCategory`, `assignTicket`, `activationNotices(ticket): TicketNotice[]`, `notifyTicket(db,notice,deps?)`. Types: `TicketRow`, `TicketMessageRow`, `TicketEventRow`, `TicketActor`, `CoreOpts`, `TicketNotice`.
files.ts: `isUploadId`, `ticketUploadsRoot`, `ticketUploadsDir(ticketId)`, `ticketUploadPath(ticketId,fileId)`, `deleteTicketUploads`, `moveTicketUploads(from,to,ids)`, `ticketUploadsTotalBytes(db)`.
Domain: see JSDoc in each file. Main ones: `ticketCode/ticketTag/parseTicketTag/parseTicketCode/ticketSubject/ticketDeskPath/ticketPortalUrl`; `canTransition/nextStatusOnCustomerMessage/transitionPatch/needsReply/isActive/shiftDueForPause`; `slaDueDates/slaInfo/slaState/promiseText/addBusinessMs/businessMsBetween/isItalianHoliday`; `matchTicket/isForeignSender/subjectSimilarity/isSimilarSubject/ftsQuery`; `checkPow/leadingZeroBits/encodePowPayload/decodePowPayload/POW_BITS`; `maskEmail/countLinks/hasMarkupLinks/normalizeDomain/fillCanned/isAutomatedAddress/linkify`; zod schemas in `validation.ts`.
`src/lib/sha256.ts`: `sha256(input: string): Uint8Array`. `public-paths.ts`: `TICKET_POST_MAX` (9 MB).

## Decisions DESIGN did not cover
- Notices are not sent in the transaction: caller commits, then calls `notifyTicket` for each of `activationNotices(ticket)`.
- Auto-assignment at activation keeps status `nuovo`; a staff `assignTicket` on a `nuovo` ticket moves it to `in_lavorazione`.
- AI/system `setCategory` on an unassigned active ticket applies the category's auto-assignment.
- Reopen gives a fresh `resolutionDueAt` from now.
- `CreateTicketInput.skipAck`; email with `emailAck` off also sets `ackSentAt = now`.
- `risolto -> chiuso` keeps `resolvedAt` (deviation from literal DESIGN text).
- `intakeSince` is ignored from the client (accepted by the schema only so a form can send the whole block); server sets it to now when `emailIntake` turns on or `accountId` changes. `assignment` is replaced, not merged. Unknown mailbox/assignee -> UserError.
- Weekday convention 0 = Sunday. `slaInfo` returns ok with kind null for spam and da_confermare.
- `next.config.ts`: global `X-Robots-Tag` rule is first; the later `/s/` and `/firma/` blocks ("noindex, nofollow") may override it on those paths.
- `TICKET_DNS=fake` is refused in production alongside the other fake transports.

## Notes for B/C/D
- e2e should assert the `X-Robots-Tag` header.
- Settings UI must send `businessHours` and `sla` whole (nested objects are replaced).
- Web tickets: call `confirmTicket`, then `notifyTicket` for `activationNotices`. HMAC signing of PoW challenges lives in B.

## Requested changes in files I don't own
None.

## Known weak points
- `consumed` after a pause reads slightly low in `slaInfo`; recomputing a priority from start loses earlier pauses.
- `tsc`: clean on my paths. eslint: 0 errors, 4 `no-unused-vars` warnings (destructure-to-omit pattern in settings.ts and core.ts).

## Results
Full unit suite: 133 files passed, 1 skipped; 2334 tests passed, 3 skipped.
