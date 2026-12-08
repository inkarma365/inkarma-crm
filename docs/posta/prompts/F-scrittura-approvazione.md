# Agent F — composing, AI drafts, the approval desk, nav badge, «Oggi» card

Read `docs/posta/prompts/_comune.md`, `docs/posta/prompts/_ui.md`, then the reports A, B, C, D in
`docs/posta/reports/`. You work at the same time as E (mail client) and G (settings, Iscrizioni).
Implement UX.md §2 «Prepara risposta», §3 «Bozza dell'assistente / composer», §4 «Da approvare», the
nav item + badge, and the «Posta» card on the Oggi page.

## You own

- `src/components/mail/compose/**` — replace the coordinator's stubs `draft-panel.tsx` and
  `compose-dock.tsx` keeping their exported names and props (E codes against them):
  `<DraftPanel messageId accountId threadId draftId? />`, `openCompose({ kind, accountId?,
  replyToMessageId?, draftId? })`, `<ComposeDockHost />`. Add: composer form (letter surface),
  recipients field with suggestions (`GET /api/posta/destinatari?q=`), attachments (D's upload
  route), «Da verificare» checklist, quick revisions, generation panel (instructions, chips, tone,
  kind, model/KB/skills line with per-draft overrides), streaming client for
  `POST /api/posta/bozze/genera` (SSE over `fetch` + `ReadableStream`, abort with «Interrompi»),
  autosave (3 s debounce, version conflicts), the approval strip using `PerforatedStrip`, the stamp
  moment + undo countdown (`aria-live`), «Invia più tardi» menu, send error banner + «Riprova».
- `src/app/(app)/posta/approvare/**` (the desk), `src/app/(app)/posta/scrivi/**` (mobile full page),
  `src/app/(app)/posta/compose-actions.ts` (server actions wrapping D's draft functions and C's
  `retriage` is E's — not yours)
- `src/components/shell/nav-items.ts`, `app-sidebar.tsx`, `bottom-nav.tsx` (only: the «Posta» item
  second after «Oggi» with `Mail` icon, and a numeric badge fed by an initial server value + the
  `window` event `mail:counts` `{ badge }` that E dispatches; render nothing when 0). The badge's
  initial value: compute in `src/app/(app)/layout.tsx`? **No — E owns that file.** Instead fetch
  `GET /api/posta/messaggi/conteggi` once on mount in a tiny client component and then listen to the
  event. Hide the item for users with no accessible account? Keep it visible (an empty state explains).
- `src/components/today/mail-card.tsx` + the minimal insertion in `src/app/(app)/page.tsx` (Oggi):
  «Posta» card with drafts to approve, urgent and important unread, links to the views; nothing when
  the user has no accounts.
- `tests/unit/mail-compose-*.test.ts` you create

## Behaviour that must be exact

- AI draft label «Bozza dell'assistente · <modello> · <costo>» in assistant ink; becomes «Bozza
  modificata da te» after a user edit (D's `editedByUser`).
- «Approva e invia» is the primary action in assistant ink, ⌘/Ctrl+Enter, shows «(2 da verificare)»
  while notes are unchecked (checking is client state saved with the draft only if D stores it — if
  not, keep it local and note it). It calls D's `approveDraft` with the current `version`; on success
  the stamp appears (reduced motion: no scale), then «Invio tra N s · Annulla» with a draining bar;
  «Annulla» calls `cancelSend`; after `sendAt` the panel listens for `draft:update` (E's SSE hook or
  a short poll of the draft) and shows «Inviata alle HH:MM · Vedi in Inviata». Never call send in any
  other way. Unsaved edits are saved (with version) **before** approving; if the save fails, approval
  doesn't happen.
- Generation: steps in grey, text streaming into the letter, «Interrompi»; on error the previous text
  stays and the error says what to do. The instructions textarea keeps its content after generation
  (so the user can tweak and regenerate).
- Desk `/posta/approvare`: two columns (original compact + draft), `j`/`k`, `e`, ⌘/Ctrl+Enter, `r`,
  `Canc` (with confirm), progress «1 di N», filters by account, moves to the next draft after
  approval, empty state text from UX.md. Mobile: original folded above the draft.
- Composer dock (desktop): bottom-right, 560×640, minimise, up to 2 open, Escape minimises (never
  discards); mobile `/posta/scrivi`. Leaving with unsaved changes uses the CRM's `unsaved-guard`
  pattern (`src/components/shell/unsaved-guard.tsx`).

## Report

`docs/posta/reports/F.md`: components and props, actions, what you assumed about D/C shapes, gaps.

## Notes from the coordinator (after reports C and D)

- The generation stream is a POST: read it with `fetch` + `ReadableStream`, never `EventSource`.
  Replace the streamed text with `done.body` at the end; the first `step` event carries `draftId`.
- Attachment upload/delete (`/api/posta/bozze/:id/allegati`) return a new `version`: adopt it, and
  never run an upload in parallel with an autosave (queue them).
- `editedByUser` comes with `DraftView`. Per-note «verificato» checks are not stored by D: keep them
  client-side and note it.
