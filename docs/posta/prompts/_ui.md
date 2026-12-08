# Rules shared by the UI agents (E, F, G)

In addition to `_comune.md`:

- Read `docs/posta/UX.md` completely and open `docs/posta/mockup.html` (it is the visual reference:
  hierarchy, spacing, density, the stamp, the assistant ink, the perforated approval strip). Build with
  Tailwind 4 + the CRM's shadcn components (`src/components/ui`), lucide icons, the CRM tokens
  (`src/app/globals.css`). Do not add global CSS outside the tokens the coordinator added; component
  styles go in Tailwind classes.
- **Shared primitives** are in `src/components/mail/primitives.tsx` (written by the coordinator):
  `Stamp` (`size` xs/sm/md/lg, `decorative` when the name is written beside it), `PriorityRule`
  (row must be `relative`), `PriorityLabel`, `CategoryLabel`, `AssistantNote`, `AssistantInk`,
  `DraftReadyMark`, `PerforatedStrip` (last child of a bordered `overflow-hidden bg-card` card),
  `Postmark`, `MailTime` + pure `formatMailTime(date, now)` / `formatMailDateFull`, and the
  `font-letter` utility for Literata. Read the file's doc comments. Use them; never re-implement a
  stamp or the strip. If you need a change there, describe it in your report.
- All ids (accounts, messages, drafts, threads) are **strings**; draft kinds are the Italian
  `DraftKind` values (`nuova`, `risposta`, `risposta_tutti`, `inoltro`).
- Server reads: call the server functions of B/C/D (see their reports in `docs/posta/reports/`)
  from Server Components, and the JSON routes from client components. Mutations: wrap the server
  functions in **your own** `actions.ts` (`"use server"`, `requireUser()`/`requireAdmin()` first,
  return `{ ok: true, … } | { ok: false, error }` with `userMessage(e, "<context>")`), like
  `src/app/(app)/impostazioni/stato-server/actions.ts`.
- Quality floor (the coordinator checks it): keyboard reachable with visible focus; never colour
  alone; `aria-live` for async results; works at 360 px without horizontal scroll and on desktop
  1280–1920; dark and light themes; `prefers-reduced-motion`; loading skeletons instead of spinners for
  lists; every empty state and error state from UX.md with its exact wording; Italian text in plain
  words; buttons named by what happens («Approva e invia», «Disiscrivi»).
- No `dangerouslySetInnerHTML` anywhere in the mail UI (email HTML lives only inside the sandboxed
  iframe served by B's route).
- Client state: keep it simple (React state + `useSyncExternalStore` for the SSE store if useful);
  no new state libraries. No new npm packages.
- Unit tests (vitest, node environment) for the pure logic you write (keyboard map, list
  reducers, formatting). The coordinator writes the e2e specs: give stable accessible names and
  `data-testid` only where an accessible name is impossible.
