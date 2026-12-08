# Agent E — the mail client (three panes, list, reader, actions, search, keyboard)

Read `docs/posta/prompts/_comune.md`, `docs/posta/prompts/_ui.md`, then the reports A, B, C, D in
`docs/posta/reports/`. You work at the same time as F (composer, AI drafts, approval desk, nav, Oggi)
and G (settings, Iscrizioni). Implement UX.md «Pagina a tutta larghezza», «1. Posta» (rail, list,
reader, context column), «Navigazione e scorciatoie globali» (keyboard), responsive behaviour.

## You own

- `src/app/(app)/layout.tsx` (only the full-bleed switch: a small client component, e.g.
  `src/components/shell/main-frame.tsx`, that picks the `<main>` classes from `usePathname()` per
  UX.md; `/posta/impostazioni/**` and `/posta/iscrizioni` keep the normal layout)
- `src/app/(app)/posta/layout.tsx` (Literata via `next/font/google`, variable `--font-letter`, the
  SSE provider, the compose dock host from F: render `<ComposeDockHost />` imported from
  `@/components/mail/compose/compose-dock`), `src/app/(app)/posta/page.tsx`,
  `src/app/(app)/posta/vista/[vista]/page.tsx`, `src/app/(app)/posta/casella/[accountId]/[[...folder]]/page.tsx`,
  `src/app/(app)/posta/actions.ts`, `src/app/(app)/posta/loading.tsx`
- `src/components/mail/client/**` (new): rail, list, row, reader, thread, message frame (iframe),
  assistant panel, correction menu, attachments, context column/customer card, action bar, bulk bar,
  search box with operators help, snooze menu, move menu, shortcuts help dialog, mobile views,
  `use-mail-events.ts` (SSE client), `keyboard.ts` (pure keymap + `useMailShortcuts`)
- `tests/unit/mail-ui-*.test.ts` you create

Not yours: `src/components/mail/primitives.tsx` (coordinator), `src/components/mail/compose/**` and
the approval desk (F), settings/iscrizioni (G), any `src/server/**`.

## Integration points with F (both of you code against these; F owns the files)

- `@/components/mail/compose/draft-panel`: `<DraftPanel messageId accountId threadId draftId? />` —
  you render it at the bottom of the open thread (UX.md «Bozza dell'assistente in fondo al thread»).
  It shows the existing draft of the thread or the «Prepara risposta con l'assistente» entry point.
- `@/components/mail/compose/compose-dock`: `openCompose({ kind, accountId?, replyToMessageId?,
  draftId? })` (a client function that opens the docked composer on desktop or navigates to
  `/posta/scrivi?…` on mobile) and `<ComposeDockHost />`. Your Rispondi / Rispondi a tutti / Inoltra
  / Scrivi buttons and the `r`/`a`/`f`/`c`/`i` keys call `openCompose` (or focus the DraftPanel's
  instructions for `i`).
- The coordinator has put **stubs** with these exact props in F's paths so you compile from the start.

## Work

1. **Routes and data.** URL = state: view/account/folder in the path, `?m=<messageId>` open thread,
   `?q=` search, `?ordine=importanza`. Server components read initial data with B's `listMessages`
   and `getCounts` (fast first paint); the client then pages with `GET /api/posta/messaggi`, opens
   threads with `GET /api/posta/messaggi/[id]` (so `j`/`k` don't trigger RSC navigation — update the
   URL with `history.replaceState`/`pushState`, which Next 16 integrates with `useSearchParams`; read
   the Next docs on it). Mark as read when a thread is open for 1.5 s (setting-free, like most clients)
   and on explicit action.
2. **Rail** (UX.md): Scrivi, views with counts (Da approvare in assistant ink), accounts with stamps,
   unread, error dot + tooltip + link to settings, expandable folder tree in the order given, footer
   links (Impostazioni admin only). Collapsed 64 px mode at 1024–1279 px; `Sheet` at 768–1023;
   mobile: rail is the first screen of `/posta` (list of views and accounts) — choose the simplest
   correct mobile flow and document it.
3. **List**: rows exactly as UX.md «Riga» (priority rule, stamp in multi-account scopes, unread dot,
   compact time, subject + snippet, assistant summary line when `showSummaries`, attachment/star/
   «Bozza pronta» indicators, thread count), keyset infinite scroll, «3 nuove» pill on live updates
   while scrolled, selection (checkbox on hover/focus, `x`, Shift+click range, select all in view),
   bulk bar (Archivia, Elimina, Segna come letta/non letta, Sposta, Spam, Rimanda), sort toggle,
   filters menu, search box with operator hints (popover listing the operators of UX.md) and the
   empty states. Optimistic updates with rollback + toast on failure. Accessible: `role="listbox"` with
   `aria-multiselectable` and `aria-activedescendant`, or a roving-tabindex grid — pick one and test it
   with the keyboard.
4. **Reader**: action bar (all actions of UX.md, with icons + labels at ≥ 1440 px, icons + tooltips
   below), header (subject, sender avatar initials, address, → stamp + account, folded recipients,
   date with full tooltip), alerts (phishing / moved to spam with «Non è spam» / images blocked with
   «Mostra immagini» and «Sempre da questo mittente» — B's `mail_sender_pref` needs a server function:
   if B didn't export one, add the write in your `actions.ts` with Drizzle and note it), assistant
   panel (summary, key points, deadline, priority label + reason, suggested-action button, «Correggi»
   menu → B's `setTriageOverride`/`markSpam`/`markNotSpam`, «L'assistente sta leggendo…» skeleton
   when `triageStatus` is `da_fare`/`in_corso`, error with «Riprova» → C's `retriage`), the thread
   (older messages folded into one-line rows, the last one open), message frame (iframe from
   `/api/posta/messaggi/[id]/corpo`, sandbox exactly as DESIGN, white background, auto height via
   ResizeObserver on `contentDocument`, plain text in `font-letter` with linkified URLs and folded `>`
   quotes), attachments row with menu (Apri, Scarica, Salva nei File — if no server function exists for
   saving into the drive, leave the item out and note it), «Altro» menu (non letta, .eml, intestazioni
   dialog, stampa, crea attività, nuovo progetto, collega cliente — link to existing CRM pages with
   prefilled params where they exist; otherwise omit and note), and the `<DraftPanel>` at the end.
   Context column ≥ 1536 px (customer card, open projects, domains/renewals, recent mails with this
   sender, «Crea cliente»/«Nuovo progetto» links); below that width a collapsible section under the
   header.
5. **Real time**: `use-mail-events.ts` subscribes to `/api/posta/eventi` (EventSource, reconnect with
   backoff, 60 s polling fallback, reload list + counts after reconnect), updates list, counts, open
   thread, and the nav badge (dispatch a `window` event `mail:counts` with `{ badge }` that F's nav
   badge listens to).
6. **Keyboard**: the full map of UX.md in a pure `keyboard.ts` (tested), never active in inputs,
   textareas, contenteditable or open dialogs; `?` help dialog listing them.
7. **Mobile** (< 768): one pane at a time, back button, bottom action bar above the `BottomNav`,
   swipe left = archive, swipe right = read/unread, with the same actions also as buttons.

## Report

`docs/posta/reports/E.md`: routes, components, how state/URL works, integration points used, missing
server functions you worked around, known gaps.

## Notes from the coordinator (after reports B, C, D)

- All ids are strings; dates in B's query results are **epoch ms**.
- List items carry `ids` (every message of the thread in that list): pass `ids` to the bulk actions,
  not just `id`. Actions return `{ ok, failed: [{ id, error }] }` (max 500 ids): show partial failures.
- `getThread` marks nothing as read: mark the opened messages read yourself (once, on open).
- Badge: `getCounts().badge` (drafts to approve + urgent unread); dispatch `mail:counts { badge }`
  after every counts refresh.
- Blocked images: header `X-Immagini-Bloccate` on `/corpo`, plus `setSenderImages` for «Mostra sempre
  da questo mittente».
- «Salva nei File»: B did not write a server function — leave it out of the attachment menu (Apri,
  Scarica only). The coordinator may add it later.
- The SSE stream closes after 30 min: reconnect silently (with backoff) and refetch counts on reconnect.
- `retriage` (C, `src/server/ai/triage.ts`) is yours to wrap in an action («Riprova» on the assistant
  panel when triage is `errore`/`saltato`).
- The rule-condition type gained `fromAddress` (exact sender); nothing to do on your side.
