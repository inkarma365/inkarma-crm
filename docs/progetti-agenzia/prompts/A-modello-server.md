# Agent A — data model, domain and server (projects instead of repair jobs)

You are working in `/home/t3code/Desktop/projects/inkarma-crm` (Next.js 16, React 19, Drizzle on
node:sqlite, zod 4 via `@/lib/zod-it`, vitest). Before anything run
`export PATH=$HOME/.local/node22/bin:$PATH` in every shell (system node is 18 and will not work).

Read first, completely: `AGENTS.md`, `docs/progetti-agenzia/DESIGN.md` (the contract you implement),
the top of `CHANGELOG.md`. UI text is Italian, code comments English. The repo is public: never
write secrets, server addresses or passwords anywhere.

## Goal

Turn the repair/data-recovery "pratiche" into web-agency **projects** at the data, domain and
server layers, exactly as DESIGN.md says. You run alone; after you, three agents work in parallel
on the UI (B), the emails (C) and PDFs/conditions/branding (D). They build on what you leave, so
your types and function signatures are the contract: keep them simple and document them.

## You own (only you edit these)

- `src/db/**`, `drizzle/**` (new migration only; never edit the two existing migrations)
- `src/domain/**` **except** the text content of `default-templates.ts` and
  `default-conditions.ts` (you create those two files, see below) and `news.ts` (do not touch)
- `src/server/**` **except** `src/server/files/**` (only the import fix-ups strictly needed to
  compile) — the email *layout* work is agent C's; you only change data/variables
- `src/lib/**` (only where job/device/workspace/status code lives, e.g. `public-paths.ts`,
  `env-check.ts` must not change unless a device feature is referenced)
- server actions under `src/app/**/actions.ts`, `edit-actions.ts` and API route handlers
  `src/app/api/**/route.ts` that are job/device related (delete `api/devices/check` and
  `api/jobs/[id]/labels`; keep `api/jobs/[id]/receipt` compiling against your new data)
- unit tests in `tests/unit/**` for everything above (update, delete, add)

Do **not** edit `src/components/**`, `src/pdf/**`, page/layout `.tsx` files under `src/app/**`,
`tests/e2e/**`, `CHANGELOG.md`, `src/domain/news.ts`. TypeScript errors that remain **only** in
those places are expected after you: agents B and D fix them. List them in your report
(`npx tsc --noEmit 2>&1 | grep -E "^src/(components|pdf|app/.*\.tsx)" | cut -d'(' -f1 | sort | uniq -c`).

## Steps

1. **Catalog and status** (`src/domain/catalog.ts`, `status.ts`): `Workspace = "web" | "mkt"`,
   `WORKSPACES` with labels/prefixes from DESIGN, `isWorkspace` unchanged in behaviour.
   Replace `DEVICE_TYPES`/`SYMPTOMS`/`symptomsFor` with `PROJECT_TYPES`, `projectTypeLabel(ws, key)`,
   `isProjectType(ws, key)`. New `STATUSES`, `NEXT`, `isTerminal` per the table. Export also
   `PROJECT_PHASES` (the 6 public phases `brief, analisi, proposta_inviata, in_sviluppo,
   in_revisione, online` with short labels) and `phaseIndex(status)` (approvato → index of
   proposta_inviata done, i.e. next is in_sviluppo; rifiutato/annullato → -1; chiuso → last) for the
   public page progress bar. Add `src/domain/paths.ts` with `projectHref(id) => \`/progetti/${id}\``
   and replace every hard-coded `/pratiche/` in files you own with it (grep).
2. **Schema** (`src/db/schema.ts`): as DESIGN «Dati del progetto». Drop the device tables, the
   device-only columns, `secret_reveal`; add `title`, `deadline`, `domainId` (FK to
   `domain_name.id`, `onDelete: "set null"`, index `job_domainId_idx`); `assignment_rule.deviceType`
   → `projectType`, drop its `category`. Workspace enums → `["web","mkt"]` everywhere (job, event,
   assignment_rule). Then `npx drizzle-kit generate --name progetti_agenzia`; read the SQL and make
   sure it applies on a DB built by the two earlier migrations (`createTestDb` in tests does this —
   run the test suite). If drizzle-kit asks interactive rename questions, answer "create column" /
   "drop" (no renames are intended; there is no data). If it cannot run non-interactively, write the
   migration folder by hand in the same format as the existing ones (`migration.sql` +
   `snapshot.json`), with SQLite table rebuilds (`PRAGMA foreign_keys=OFF` … `__new_job` … rename).
3. **Defaults** (`src/domain/defaults.ts`): `conditions: { web; mkt }`, remove `custodyDays` and
   `workCopyDays` from `Settings`/defaults and from `settings-validation.ts` + `server/settings.ts`
   (a stored settings JSON with those keys must still load: strip unknown legacy keys when reading,
   do not throw). Move `TEMPLATES` + `quoteTemplate` default texts into new
   `src/domain/default-templates.ts` (export `DEFAULT_TEMPLATES`, `DEFAULT_QUOTE_TEMPLATE`) with
   one simple, correct agency text per new status (agent C rewrites them; use `{{progetto}}` not
   `{{dispositivo}}`, `emailEnabled` defaults per DESIGN). Move conditions into new
   `src/domain/default-conditions.ts` exporting `CONDITIONS_WEB`/`CONDITIONS_MKT` (a short placeholder
   «BOZZA» text is fine: agent D writes the real one). `defaults.ts` imports both.
   Template validation must reject `{{dispositivo}}` with «Il segnaposto {{dispositivo}} non esiste
   più: usa {{progetto}}» and accept the placeholders listed in DESIGN.
4. **Project creation** (`src/domain/intake.ts`, `src/server/intake.ts`, `src/server/jobs.ts`):
   new input schema: `workspace, customer (existing id or new customer as today), title,
   projectType, description, urgency, deadline?, domainId?, linkedJobId?, assigneeIds?` (keep what
   assignees/rules/events do today). Remove device, serial, secret, accessories, intake mode,
   tracking, priority-data handling. Keep the draft/"bozza" mechanism if it is server-side; drop
   `v: 1` draft fields that no longer exist (bump draft version to 2 and discard v1 drafts).
   `deadline`: when set, create the same kind of due event the old flow created for a deadline, if
   such a mechanism exists; otherwise just store it. Validate `domainId` belongs to the customer.
5. **Edit, status, quote, signature, public, page, list, search, customers, rules, priority,
   todo, events, tasks, calendar, ics, documents** (server + domain): remove devices everywhere;
   the human label of a project is `title` (where the old code showed "devices", show the title;
   `TodoJob.devices` → `title`). `job-changes.ts` diff covers title, type, description, urgency,
   deadline, domain, linked project. Status message context (`jobMessageContext`): variables
   `cliente, codice, progetto, tipo, linea, link, azienda, importo, preventivo, stato, consegna`
   (`consegna` = deadline formatted `d MMMM yyyy` in Italian or empty). Keep `buildWhatsAppUrl`.
   `public-job.ts` returns what the public page needs (title, type label, line label, status,
   phase index, deadline, quote state, company contacts) and nothing internal.
   `job-list.ts` filters: status, urgency, type (instead of device type), assignee, text search on
   code/title/customer. `search.ts`: jobs match code, title, customer. Rules (`rules.ts`) match
   workspace + projectType + urgency.
   ICS/calendar: wording «Progetto», workspace labels from WORKSPACES, PRODID `-//inKarma//CRM//IT`.
   `documents.ts`: provide the data the new «Scheda progetto» PDF needs (agent D renders it):
   export a type `ProjectSheetData` and a builder; delete label data.
6. **Delete** dead modules listed in DESIGN (devices, serial, label-grid, revealSecret, device check
   route, labels route) and their tests. Keep `getSecretsKey`.
7. **Tests:** update every unit test you touched to the new model (fixtures with
   `workspace: "web"`, statuses, title). Add tests for: status flow (`suggestedNext`, terminal,
   `phaseIndex`), `projectTypeLabel`, creation validation (title required, wrong-customer domain
   refused, deadline format), template validation rejecting `{{dispositivo}}`, migration applies
   (createTestDb), legacy settings keys ignored on read. Leave tests of pure UI/PDF/email layout to
   the other agents but keep them compiling if they only import your types (you may fix
   `tests/unit/pdf.test.ts` data fixtures only if needed for compile; D owns its assertions).

## Done when

- `npx vitest run` passes except tests that exercise `src/components`, `src/pdf` or email
  wording owned by C/D — list any failing test file and why.
- `npx tsc --noEmit`: zero errors outside `src/components/**`, `src/pdf/**`, `src/app/**/*.tsx`.
- `npx eslint src/db src/domain src/server src/lib tests/unit` clean.
- `grep -rn "preso_in_carico\|in_diagnosi\|preventivo_inviato\|in_lavorazione\|riconsegnato\|jobDevice\|deviceType\|symptoms\|secretEnc\|\"rd\"\|\"re\"" src/db src/domain src/server src/lib tests/unit`
  → nothing (or a justified line in your report).

Do not run `npm run build` or Playwright, do not commit. Final report (concise, English): what
changed per area, new exported types/functions that B/C/D must use (with signatures), the migration
folder name, remaining tsc errors by file, any decision you had to make that DESIGN did not cover.
