# Agent B — project UI (Sonnet)

First read `docs/progetti-agenzia/prompts/_comune.md` and follow it.

## Goal

Agent A changed the model and server: jobs are now agency **projects** (title, type, brief,
deadline, linked domain; no devices, serials, device passwords, accessories, intake mode, labels,
custody). Make every project screen match DESIGN.md and compile against A's code, then update the
e2e specs.

## You own

- `src/components/intake/**` (the «Nuovo progetto» form; delete device/serial/symptom/recovery
  field components)
- `src/components/job/**` (project page cards, list, filters, status menu, edit dialog; delete
  `devices.tsx`, `secret-reveal.tsx`)
- `src/components/today/**`, `src/components/calendar/**`, `src/components/public/**`,
  `src/components/signature/**`
- `src/components/customer/**` only where it shows the customer's jobs/projects
- `src/components/shell/search-command.tsx`, `src/components/shell/new-intake-button.tsx`
- `src/components/settings/rules-editor.tsx`, `conditions-editor.tsx` (editor UI: tabs web/mkt,
  no custody/work-copy fields), `company-form.tsx` (remove custody/work-copy fields, keep
  `staleDays` as «Segnala i progetti fermi da … giorni»)
- pages and layouts (`.tsx`) under `src/app/(app)/` for: `page.tsx` (Oggi), `w/**`,
  `pratiche/**` → **move to `progetti/**`** (`git mv`; the `actions.ts`/`edit-actions.ts` inside
  move too and you may fix their imports/paths), `calendario/**`, `clienti/[id]/page.tsx` (projects
  part only), `impostazioni/page.tsx`, `impostazioni/regole/**`, `impostazioni/condizioni/page.tsx`
- `src/app/s/**`, `src/app/firma/**` (public project page and signature page)
- `tests/e2e/**` except `pwa.spec.ts` (agent D)

Not yours: `src/server/**`, `src/domain/**`, `src/db/**` (agent A is done; ask in your report),
`src/server/email/**` and `impostazioni/messaggi|rinnovi` (C), `src/pdf/**`, `nav-items.ts`,
`app-sidebar.tsx`, `bottom-nav.tsx`, `mobile-top-bar.tsx`, `globals.css`, `manifest.ts` (D).
Workspace colour tokens become `--ws-web` / `--ws-mkt` (D renames them in `globals.css`); use those
names (`var(--ws-${workspace})` patterns keep working).

## Screens

1. **Nuovo progetto** (`/w/<ws>/nuova`): sections Cliente (existing customer picker / new customer,
   unchanged), Progetto (Titolo*, Tipo* as a chip/segmented choice from `PROJECT_TYPES[ws]`,
   Brief* = description textarea with hint «Obiettivi, pagine o attività richieste, riferimenti»,
   Urgenza, Consegna prevista (date input → day key), Dominio (select of the chosen customer's
   domains, optional, hidden when none), Progetto collegato (optional, as today), Assegnatari
   (as today, rules prefill). Keep the draft offer/autosave behaviour if A kept drafts (v2).
   Submit button «Crea progetto»; after creation go to `/progetti/<id>`. Mobile-friendly (the form
   is used on phones): single column, sticky action bar as today.
2. **Pagina progetto** (`/progetti/<id>`): header with code, title, line badge, type, status menu
   (new statuses; quote-only statuses still go through the quote dialog), urgency, deadline («Consegna
   prevista 12 gennaio» + red when past and not terminal), domain link to `/domini/<id>`, customer
   link. Cards: Brief, Preventivo/Proposta (quote-card: wording «proposta»), Scheda e firma
   (documents/signature: «Scheda progetto» PDF, firma su tablet, invio link di firma), Note,
   Allegati/Foto (keep `photos.tsx` as «Allegati»), Attività (tasks), Calendario, Progetti collegati,
   Timeline, WhatsApp button. Remove devices, secret, labels, intake mode, tracking, custody hints.
   Edit dialog: title, type, brief, urgency, deadline, domain, linked project.
3. **Liste** (`/w/web`, `/w/mkt`): columns Codice, Progetto (title + type), Cliente, Stato,
   Consegna, Assegnatari, Aggiornato; filters status/urgency/type/assignee/search; «fermi da N
   giorni» badge uses `staleDays`. Empty state «Nessun progetto».
4. **Oggi** (`/`): job rows show title instead of devices; wording «progetto».
5. **Calendario**: event dialog links «Progetto»; workspace labels from `WORKSPACES`.
6. **Cliente** (`/clienti/<id>`): the jobs list becomes «Progetti» with title/type/status.
7. **Pubblica** `/s/<token>`: company name, «Il suo progetto» + code + title, line/type, a phase
   progress bar from `PROJECT_PHASES`/`phaseIndex` (accessible: `<ol>` with `aria-current="step"`),
   consegna prevista, quote panel (approve/reject, wording «proposta»), company contacts. Closed /
   cancelled / rejected states shown with a clear message. `/firma/<token>`: «Firma della scheda
   progetto», conditions of the line, signature pad.
8. **Impostazioni**: rules editor matches workspace + project type + urgency; conditions editor has
   two tabs «Siti ed e-commerce» / «Marketing e grafica»; company form without custody fields.
9. Search palette: projects show `code — title · customer`, link `projectHref(id)`.

Use `projectHref` from `src/domain/paths.ts` for every project link. Keep accessibility as it is
(labels, roles): the e2e and a11y specs rely on accessible names.

## e2e specs

Update every spec in `tests/e2e/` you own to the new flow (create a project with title + type
instead of a device, statuses, `/progetti/` URLs, texts). Delete steps/specs that only test removed
features (serial check, labels, device secret, custody). Keep `tests/e2e/helpers.ts` helpers
working (`createJob`-style helpers become project helpers). You cannot run Playwright: make the
specs consistent by reading the components you wrote (accessible names, button texts). Also update
`tests/unit/**` tests that render your components, if any.

## Done when

`npx tsc --noEmit 2>&1 | grep -E "src/(components/(intake|job|today|calendar|public|signature|customer)|app/)"`
shows nothing you own; eslint clean on your paths; `grep -rIn "pratica\|Pratica\|dispositivo\|Dispositivo\|/pratiche" src/components src/app tests/e2e`
returns nothing in your files.
