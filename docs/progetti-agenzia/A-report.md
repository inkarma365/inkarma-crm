# Rapporto dell'agente A (modello e server) — per B, C, D

Stato: `src/db`, `src/domain`, `src/server`, `src/lib` compilano; eslint pulito; vitest 1358 ok. Restano
rotti solo i file di B/D (componenti, pagine `.tsx`, `src/pdf/**`, `tests/unit/pdf.test.ts`, 4 test di
`signature.test.ts` che dipendono da `src/pdf/receipt.tsx`).

## Migrazione

`drizzle/20261206075049_progetti_agenzia/` (scritta a mano: ricostruisce `job`, toglie `device`,
`job_device`, `secret_reveal` e le colonne del dispositivo, aggiunge `title`, `deadline`, `domainId`).

## API nuove

- `@/domain/paths`: `projectHref(id) => "/progetti/${id}"`.
- `@/domain/catalog`: `Workspace = "web" | "mkt"`, `WORKSPACES`, `isWorkspace`,
  `PROJECT_TYPES: Record<Workspace, {key,label}[]>`, `isProjectType(ws, key)`, `projectTypeLabel(ws, key)`.
- `@/domain/status`: nuovi `STATUSES`, `NEXT`, `PROJECT_PHASES`, `phaseIndex(status)`.
- `@/domain/intake`: `IntakeDraft`, `emptyDraft`, `validateDraft(d) => FieldErrors`, `IntakePayload`,
  `draftToPayload`, `intakeTarget`, `DRAFT_VERSION = 2`, `LinkableJob`, `DomainOption`, `URGENCY_OPTIONS`.
- `@/server/jobs`: `intakeInput`, `createJob(db, input, userId, deps)`, `jobPatch`,
  `updateJobDetails(db, id, patch, userId, deps)`, `assignmentNotice`, `jobTypeLabel`, `LINK_MISSING`,
  `LINK_INVALID`, `ASSIGNEE_INACTIVE`.
- `@/server/intake`: `submitIntake(db, input, after, userId, deps, intakeId?)`,
  `linkableJobs(db, customerId, opts?)`, `customerDomainOptions(db, customerId)`.
- `@/server/documents`: `loadProjectSheetData(db, jobId, baseUrl, {unsigned?}) => ProjectSheetData | null`
  (sostituisce `loadDocumentData`).
- `@/server/public-job`: `PublicJob`, `loadPublicJob` (con `phaseIndex`, `canRespond`).
- `@/server/status`: `jobMessageContext(db, jobId, baseUrl)`; segnaposto `cliente, codice, progetto, tipo,
  linea, link, azienda, importo, preventivo, stato, consegna`.
- Test: helper `tests/helpers/project.ts` → `projectInput(customerId, over)`.

## Decisioni

- Urgenza: chiavi invariate `standard|priorita|emergenza`, etichette Normale/Alta/Urgente;
  `URGENCY_REASON = {emergenza: "Urgente", priorita: "Alta"}`.
- `{{dispositivo}}` rifiutato nei template: «Il segnaposto {{dispositivo}} non esiste più: usa {{progetto}}».
- Condizioni: oggetto `strict` con solo `web`/`mkt`; le chiavi vecchie salvate si ignorano in lettura.
- Bozze v1 scartate. Idempotenza dell'invio in memoria per `userId:intakeId` (~10 min).
- Le regole tornano ordinate per linea (`mkt` prima di `web`), posizioni numerate per linea.
- `Symbol.for("dataflow.*")` interni rinominati `inkarma.*`.

## Da fare per gli altri

- **B:** spostare `(app)/pratiche` in `(app)/progetti`; `src/components/today/todo-row-job.tsx:16`
  `URGENCY_REASONS` → `["Urgente","Alta"]`. Errori tsc principali: `pratiche/[id]/page.tsx`,
  `intake-form.tsx`, `edit-job-dialog.tsx`, `rules-editor.tsx`, `status-menu.tsx`, `conditions-editor.tsx`,
  `s/[token]/page.tsx`, `firma/[token]/page.tsx`, `w/[ws]/nuova/page.tsx`, `clienti/[id]/page.tsx`,
  `impostazioni/regole|condizioni/page.tsx`.
- **C:** il mailer è ancora `deps.mailer.send({to, subject, text})`; `src/server/notify.ts:54` dice ancora
  «Dataflow CRM».
- **D:** `renderReceipt(db, jobId, {copies, baseUrl, now, unsigned})` deve leggere `loadProjectSheetData`;
  `ConditionsPreviewInput` senza `custodyDays`/`workCopyDays` (rompe anche
  `impostazioni/condizioni/anteprima/route.ts`); `/api/jobs/[id]/receipt/route.ts` usa ancora
  `parseCopies`; riscrivere `tests/unit/pdf.test.ts`; eliminare `src/pdf/labels.tsx`; «Dataflow» resta in
  `pwa.ts`, `sw-policy.ts`, `customer-page-metadata.ts`. **Non** rinominare l'header
  `x-dataflow-client-ip` in `client-ip.ts`: è un contratto con il proxy nginx di produzione (solo commenti).
