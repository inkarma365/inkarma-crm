# Agent E — mail client

## Verification

- `tsc --noEmit`: no errors in the whole project. `eslint` on my files: clean.
- `vitest run`: 122 files passed, 1 skipped; 2130 tests passed, 3 skipped.
- Tailwind compile: the container-query classes exist and are emitted in ascending order.
- **Nothing was run in a browser** (build, dev server and Playwright are the coordinator's). Layout at
  360 px / 1024 / 1280 / 1920, dark mode, iframe auto-height, swipe, focus moves, history/back,
  print, SSE reconnect against the real route and F's components inside the reader are unverified.

## Files

- `src/app/(app)/layout.tsx`: `<main>` replaced by `MainFrame` (other agents' `links` edits kept).
- `src/components/shell/main-frame.tsx` (`MainFrame`, `isFullBleed`).
- `src/app/(app)/posta/`: `layout.tsx`, `page.tsx`, `vista/[vista]/page.tsx`,
  `casella/[accountId]/[[...folder]]/page.tsx`, `actions.ts`, `loading.tsx`.
- `src/components/mail/client/**`
- `tests/unit/mail-ui-{events,format,keyboard,list,url}.test.ts`

## Routes and state

- `/posta`, `/posta/vista/<view>` (`arrivo` and `approvare` redirect to their own address),
  `/posta/casella/<accountId>[/<folderId>]`. A foreign account or folder is a 404.
- Path = view / mailbox / folder (real navigations; `MailClient` is keyed by it).
- `?m=` open email, `?q=` search, `?ordine=importanza`: history API only, so `j`/`k` never trigger
  an RSC navigation. Opening pushes one entry, switching replaces it, closing goes back.
- `mail-screen.tsx` (server) loads the first page and counts; the client then uses
  `GET /api/posta/messaggi`, `/<id>`, `/conteggi`, `/eventi`. My actions never revalidate.

## Full width

Everything under `/posta` except `/posta/impostazioni*` and `/posta/iscrizioni*` gets a `<main>` with
no padding or max width, height `100dvh − 3.5rem`, scrolling if the content is taller. On phones it
already reserves the bottom navigation. F's `approvare` page adds its own bottom padding on top of
that: harmless, but it can be reduced.

## What others can use

- Window event `mail:counts` `{ badge }` after every counts refresh.
- `MailProvider` (mounted by `posta/layout.tsx`) holds one SSE connection and the counts;
  `useMail()` / `useMailSignals()` in `use-mail-events.ts`. It also sets the Literata variable
  (`--font-letter-face`) on `body`, so portals get `font-letter`.
- `posta/actions.ts`: `markReadAction`, `setFlaggedAction`, `archiveAction`, `trashAction`,
  `deleteForeverAction`, `moveAction`, `spamAction`, `notSpamAction`, `snoozeAction(ids, ms|null)`,
  `correctTriageAction` → `{ ok, done, failed } | { ok: false, error }`; `retriageAction(id)`,
  `alwaysShowImagesAction(id)` → `{ ok } | { ok: false, error }`.

## Integration with F

- `openCompose`, `<ComposeDockHost />`, `<DraftPanel messageId accountId threadId />` inside
  `#bozza-assistente`. The «focus message» (latest received, else latest) is what replies, the
  assistant panel and the draft panel refer to.
- Two soft dependencies on F's markup: `i` uses `[data-mail-instructions]` (or presses the button
  starting with «Prepara risposta»), and shortcuts are muted inside `[aria-label^='Scrittura:']`
  (the compose windows). If either changes, update `focus-assistant.ts` / `keyboard.ts`.

## Decisions DESIGN did not cover

- **Mobile flow:** `/posta` opens on the list. A «Caselle e viste» button opens the rail in a Sheet
  (also used on tablets and from the 64 px column for folders). The reader covers the list (which
  keeps its scroll), with «Indietro» on top and the action bar at the bottom. Selection on touch is
  the «Seleziona» button. Swipe left = archive, right = read/unread.
- Breakpoints are container queries on the mail area, not the viewport, so the app sidebar being
  open or closed is taken into account: two panes ≥ 640, 64 px rail ≥ 840, full rail + resizable
  list ≥ 1100, context column ≥ 1360. One pane below the `md` viewport in any case.
- Action bar labels appear with the reader's width; below 480 px «Rispondi a tutti», «Inoltra» and
  «Spam» move into «Altro».
- Phishing and junk messages are requested with `immagini=0` and offer no «Mostra immagini».
- Keys act on the selection, else on the focused row, else on the open email.
- Deleting for good always asks first. In search results, archive/snooze do not remove the row.
- Print uses a hidden frame (`allow-same-origin allow-modals`, no scripts) on the `/corpo` document.

## Left out (needs work elsewhere)

- «Salva nei File» and «Aggiungi ai documenti del cliente»: no server function.
- «Nuovo progetto» and «Collega cliente» in «Altro»: no CRM page takes an email as prefill. The
  context panel links to `/w/web/nuova` and `/w/mkt/nuova` (the routes the sidebar uses today; if
  `/progetti/nuovo` replaces them, update `context-panel.tsx`).
- «Crea cliente» opens the existing `CustomerForm`, which has no prefill: the address is shown above.
- «Crea attività» uses `addTaskAction` with sender + subject as title; no link back to the email.

## Known weak points

- A live refresh reloads at most the newest 100 rows; older loaded rows can be stale until the view
  is reopened.
- «Seleziona tutte» selects the loaded rows only.
- Shortcuts do not fire while the focus is inside the email's iframe.
- `posta/loading.tsx` replaces the whole screen (rail included) while switching view.
- Moving messages of several mailboxes offers only Arrivo, Archivio, Spam, Cestino.

## For e2e

Accessible names: navigation «Caselle e viste», grid named like the view, «Cerca nella posta»,
toolbars «Azioni sull'email» and «Azioni sulle email selezionate», region «Email: <subject>»,
button «Indietro».
