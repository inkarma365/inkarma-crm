# Agent D — staff desk (`/assistenza`), settings UI, integrations in the CRM

Read `docs/assistenza/prompts/_comune.md` and `docs/assistenza/reports/A.md` first. You run in parallel
with B (public side) and C (intake, replies, AI, worker). You call C's functions from
`src/server/tickets/replies.ts` and `src/server/tickets/ai.ts` (signatures in
`docs/assistenza/prompts/C-email-ai-worker.md`); if C's file is not there yet, code against those
signatures (the integration agent will reconcile) and keep your own tests independent of C (mock).

## You own

- `src/server/tickets/staff.ts` (new): reads and writes of the desk
- `src/app/(app)/assistenza/**` (new: list, `[code]` detail, `actions.ts`, `loading.tsx`)
- `src/app/(app)/impostazioni/assistenza/**` (new) + one entry in `src/components/settings/settings-nav.tsx`
- `src/app/api/assistenza/allegati/[ticketId]/[fileId]/route.ts` (new)
- `src/components/tickets/staff/**` (new)
- nav: `src/components/shell/nav-items.ts` (item + `badge: "tickets"` + a way to hide it for users without
  access), `src/app/(app)/layout.tsx` (filter + badge count), the badge component next to
  `src/components/shell/mail-badge.tsx`, sidebar/bottom-nav/user-menu only as needed for the new badge
- Oggi card (`src/components/today/…` new file + a small edit in `src/app/(app)/page.tsx`)
- customer page section (`src/app/(app)/clienti/[id]/page.tsx`, small additive edit + new component)
- global search (`src/components/shell/search-command.tsx` / `src/server/search.ts`, additive)
- `tests/unit/tickets-staff.test.ts`, `tests/unit/tickets-attachments-route.test.ts`

Re-read every shared file right before editing; keep edits small and additive.

## What to build (DESIGN «Scrivania», «Sicurezza», «Allegati dal web»)

1. **staff.ts** — every function takes `user: MailUser` and starts with `assertTicketStaff` (A):
   `listTickets(db, user, filter, page)` (views, filters, sort by SLA/priority/updatedAt, FTS text search
   via A's `ftsQuery` + LIKE on code/subject/requester, counts per view for the tabs),
   `getTicketDetail(db, user, idOrCode)` (ticket, messages with the joined draft status, events, customer
   and job, other tickets of the requester, duplicate target, SLA state; C's `similarTickets`),
   `updateTicketFields(db, user, id, patch)` (through A's `setStatus`/`setPriority`/`setCategory`/
   `assignTicket` + direct fields: subject, tags, customerId, jobId (must belong to the customer),
   domain; assignee must have access), `addNote`, `mergeTickets(db, user, sourceId, targetId)`
   (move messages + uploads (A's `moveTicketUploads`), source `chiuso` + `mergedIntoId`, events both
   sides, no merge into itself or into a ticket merged elsewhere, drafts of the source: discard open ones),
   `markSpam(db, user, id, { block?: "email" | "dominio" })`, `notSpam`, bulk versions with per-id
   checks, `badgeCount(db, user)`, `todayTickets(db, user)`, `customerTickets(db, user, customerId)`,
   canned responses CRUD + reorder and blocks CRUD (`requireAdmin`-level: `assertMailAdmin`).
2. **Pages and components**: the list and detail exactly as DESIGN «Scrivania» describes; composer uses
   C's `openReplyDraft`, Posta's draft update (via an action that first calls C's `assertTicketDraft`),
   the existing attachment upload route of drafts, «Bozza AI» (C's `generateTicketDraft`, with
   confirmation when the text was edited), «Risposte pronte» (A's `fillCanned`), send with the «after»
   choice and the undo bar (C's `sendTicketReply`/`cancelTicketReply`/`retryTicketReply`), internal notes.
   Customer text always as text with A's `linkify`. Auto refresh every 30 s while visible, without losing
   the composer content. Mobile: cards, sticky composer, side panel below. Look at the Posta UI
   (`src/components/mail/**`) for density and patterns; reuse its primitives where they fit.
3. **Settings** `/impostazioni/assistenza` (admin): every setting of DESIGN «Impostazioni» with
   validation errors in Italian, the support mailbox select (Posta accounts), canned responses manager,
   blocked senders, warnings (AI off on the mailbox, no OpenRouter key, service not ready), link to the
   public form. Server actions → `src/server/settings.ts` patch (A) and staff.ts.
4. **Attachments route** (DESIGN «Allegati dal web»): session + `assertTicketStaff`, ids validated,
   the file must be listed in one of the ticket's messages, streaming from disk, the exact headers.
5. **Integrations**: nav item «Assistenza» (`LifeBuoy`) after «Posta», hidden without access, badge;
   Oggi card; customer page section; global search entries. Small additive edits only.

## Tests

staff.ts: operator without access → every function refuses; list views/filters/search; field updates
lock AI fields and write events; jobId of another customer refused; assignee without access refused;
merge (messages and files moved, chains, self-merge refused); spam + block; canned/blocks admin only.
Route: 404 for a file not in the ticket, headers, no session → 401/redirect per the proxy rules.

Report: `docs/assistenza/reports/D.md`.
