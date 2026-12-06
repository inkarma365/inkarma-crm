# Agent D — PDFs, conditions text, branding, news (gpt-6.1-terra, reasoning high)

First read `docs/progetti-agenzia/prompts/_comune.md` and follow it.

## Goal

Smaller, well-defined jobs: the «Scheda progetto» PDF, the agency service conditions, removing the
last «Dataflow» branding and the repair wording from navigation/PWA, the user-facing news entry.

## You own

- `src/pdf/**` (rewrite `receipt.tsx` as the Scheda progetto; delete `labels.tsx` if agent A did
  not; `conditions-preview.tsx`), `src/app/api/jobs/[id]/receipt/route.ts` (filename
  `scheda-<code>.pdf`), `src/app/(app)/impostazioni/condizioni/anteprima/route.ts`
- `src/domain/default-conditions.ts` (texts only)
- branding: `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/~offline/**`,
  `src/app/global-error.tsx`, `src/app/error.tsx`, `src/app/sw.ts`, `src/app/(auth)/login/page.tsx`,
  `src/app/(app)/novita/page.tsx`, `src/app/(app)/profilo/**`, `src/components/pwa/**`,
  `src/components/shell/app-sidebar.tsx`, `mobile-top-bar.tsx`, `nav-items.ts`, `bottom-nav.tsx`,
  `src/lib/sw-policy.ts`, `src/lib/pwa.ts`, `src/lib/customer-page-metadata.ts`,
  `src/lib/client-ip.ts` (comments only), `src/server/users.ts` and `src/server/places.ts` (strings
  only), `src/app/globals.css` (workspace tokens), `public/**` (icons only if they contain text)
- `src/domain/news.ts`
- tests: `tests/unit/pdf.test.ts`, `pwa.test.ts`, `push.test.ts`, `env-check.test.ts`,
  `sanitize.test.ts`, `ics.test.ts` (only Dataflow strings), `tests/e2e/pwa.spec.ts`

## Work

1. **Scheda progetto PDF** (`src/pdf/receipt.tsx`, @react-pdf): use `ProjectSheetData` from
   agent A (see A-report). A4, company header (name, legal name, VAT, address, contacts — only
   non-empty fields), title «Scheda progetto», code, date, customer block, project block (title,
   line, type, brief, deadline, domain), proposal block if a quote exists (amount, description,
   status of the answer), conditions of the line (text with `{{…}}` already resolved, the
   «BOZZA…» first line kept), signature area (image when signed, with name/date; empty box when
   not), QR to the public page `/s/<token>` with caption «Segua l'avanzamento del progetto».
   Keep the existing font/glyph helpers. Remove anything about devices, custody, accessories,
   labels. Update `tests/unit/pdf.test.ts` (renders, contains code/title, no «Dataflow»).
2. **Conditions** (`default-conditions.ts`): two texts, `CONDITIONS_WEB` («CONDIZIONI DI SERVIZIO —
   SITI WEB ED E-COMMERCE») and `CONDITIONS_MKT` («… — MARKETING E GRAFICA»), first line
   «BOZZA — testo da far verificare a un legale», numbered clauses as in DESIGN («Documenti e
   firma» → Condizioni): oggetto e fasi; proposta e approvazione; revisioni incluse (2 giri, poi a
   preventivo); materiali e accessi forniti dal cliente e responsabilità sui contenuti/diritti di
   immagini e testi; tempi (decorrono dalla ricezione dei materiali); pagamenti (acconto 40% /
   saldo alla messa online, salvo diverso accordo in proposta); proprietà intellettuale (al saldo;
   componenti e licenze di terzi restano dei rispettivi titolari); hosting, domini e rinnovi
   (rinnovi annuali comunicati con promemoria via email, il mancato rinnovo può causare la
   sospensione); manutenzione e assistenza (solo se prevista); (mkt only) campagne: budget
   pubblicitario a parte e nessuna garanzia di risultato; limitazione di responsabilità; foro di
   Ferrara (consumatore: residenza); privacy GDPR with a neutral holder sentence («il titolare del
   trattamento è l'azienda indicata in intestazione»), contact = `{{email}}` only if the existing
   conditions renderer supports that placeholder, otherwise no address. Plain text, same style as
   the old ones (the old texts are in git: `git show HEAD:src/domain/defaults.ts`).
3. **Branding**: `grep -rIni "dataflow\|data-flow" src tests public` must become empty in your
   files (and report any left in files you don't own). App name «inKarma CRM», short «inKarma».
   PWA shortcuts: «Nuovo progetto web» → `/w/web/nuova`, «Nuovo progetto marketing» →
   `/w/mkt/nuova`. Navigation (`nav-items.ts`): Oggi · Progetti web (`/w/web`) · Marketing
   (`/w/mkt`) · Calendario, then the existing items (Clienti, Domini, Rinnovi, File…). Pick fitting
   lucide icons (e.g. `Globe`, `Megaphone`). `globals.css`: rename `--ws-rd`/`--ws-re` (and any
   derived tokens/utilities) to `--ws-web` (blue) / `--ws-mkt` (violet) in light and dark.
4. **News** (`src/domain/news.ts`): the CRM was never published, so you may reword items of the
   existing releases that describe removed repair features (devices, serials, labels, custody,
   receipt) — keep their `n` and dates, never renumber. Add a new release on top (`n` = highest + 1,
   date 2026-12-06) in plain Italian for non-developers: «Pratiche diventano progetti» (linee web e
   marketing, fasi, consegna prevista, dominio collegato, scheda progetto), «Email rinnovate»
   (grafica con il logo testuale e il pulsante, anteprima e prova in Impostazioni — `adminOnly` for
   the settings part). Read the file's existing format and tests (`tests/unit/news*.test.ts`).

## Done when

Your test files pass; tsc and eslint clean on your paths; no «Dataflow» in your files.
