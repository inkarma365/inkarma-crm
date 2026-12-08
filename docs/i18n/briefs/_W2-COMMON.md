# Wave 2 — rules shared by every extraction/translation worker

Every wave-2 brief says "read `_W2-COMMON.md` first". These rules are part of your brief.

## Setup

- Work in **your own git worktree** created from the tip of `i18n/w1` (after R1 passed), on branch `i18n/<your id>`
  (e.g. `i18n/u2`). Commit there; do not push, do not merge, do not touch other branches.
- Node: `export PATH=$HOME/.local/node22/bin:$PATH`. Install deps in the worktree if `node_modules` is missing (`npm ci`).
- Read: `AGENTS.md`, `docs/i18n/PIANO.md` (§3 is the contract), `docs/i18n/GLOSSARIO.md` (mandatory for Croatian),
  `docs/i18n/reports/W0-A.md` and `docs/i18n/reports/W1.md` (the API), one finished example: `src/i18n/messages/profile-language.ts`
  and `src/components/profile/language-form.tsx`. Next.js 16 differs from your training data: read the relevant guide in
  `node_modules/next/dist/docs/` before using an API you are unsure about (`generateMetadata`, server actions, route handlers).

## Ownership

- You may edit **only** the files matched by your "Owns" globs, plus **new** namespace files
  `src/i18n/messages/<your-prefix>*.ts` and new tests `tests/unit/i18n-<your id>*.test.ts`, plus your report.
- Never edit: `src/i18n/*.ts(x)` (core), `src/i18n/messages/common.ts`, `labels.ts`, `profile-language.ts`, other workers'
  namespaces, `CHANGELOG.md`, `src/domain/news.ts`, `AGENTS.md`, `docs/i18n/scan-baseline.json`, `package*.json`, any
  existing test file. Need something there (a missing common key, a bug in the core)? Work around it locally (area key)
  and write it in your report under «Richieste».
- **Do not change exported function signatures** of files you own when the function is called from files you don't own,
  except by adding an optional parameter with a default that keeps today's behaviour. If a function you own returns Italian
  text consumed elsewhere, keep it and add a key/ref alongside; report it.

## How to convert

1. Italian is the source and must remain **byte-identical** to today's text (same punctuation, «», apostrophes ’ vs ',
   ellipsis …, non-breaking spaces). Copy, don't retype. Existing unit and e2e tests assert Italian text and must pass
   unchanged.
2. Server components / `generateMetadata` / server actions / route handlers: `const t = await getT(ns)`; errors to the UI:
   `userMessage(e, ctx, await getLocale())`.
3. Client components: `const t = useT(ns)`; formats `useFormat()`; zod issues on the client `localizeZodIssue(issue, useLocale())`.
4. Code under `src/server/**` and `src/domain/**` that may run in a worker: never call `getLocale()`/`getT()`; throw
   `userError(ns, key, params)` instead of `new UserError("…")`; zod custom messages via `vmsg(ns, key)`; a locale, when
   needed, is a parameter.
5. Domain labels (`STATUS_LABELS[s]`, `PRIORITY_LABELS[p]` …) in operator UI → `t` of the `labels` namespace
   (`tl(\`status.${s}\`)`); keep the domain constants untouched.
6. Plurals and counts: `t.plural(key, n)` with `plural({one, other})` / hr `{one, few, other}`. Never build plurals or
   sentences by concatenating translated fragments; one key per sentence with `{placeholders}`.
7. Dates/numbers: `useFormat()` / `getFormat()` (or `formatDate(d, locale)`); replace `toLocaleString("it-IT")` in operator UI.
8. Key naming: namespace per screen/feature, file `src/i18n/messages/<prefix>-<feature>.ts`, camelCase keys grouped by
   component (`list.empty`, `dialog.title`, `toast.saved`). ≤ ~400 keys per namespace.
9. Croatian: follow `GLOSSARIO.md` strictly (ti-form, no gendered user forms, plurals, „…“, length). Unknown term → choose,
   be consistent, list in report «Termini nuovi». Uncertain sentence → list in «Da rivedere».
10. Leave untouched: customer-facing text (PIANO §3.3 «Resta in italiano»), free text from the DB, AI prompts, `console.*`,
    developer `throw new Error`, test ids.

## Acceptance (every worker; add your area's e2e specs)

```bash
export PATH=$HOME/.local/node22/bin:$PATH
npx tsc --noEmit -p .
npm run lint
npx vitest run                     # all green; no existing test edited (git diff <base> -- tests/ shows only new files)
node --no-warnings scripts/i18n-scan.ts --verbose <your owned dirs>   # 0 findings in your files, or each one justified in the report
node --no-warnings scripts/i18n-scan.ts --baseline docs/i18n/scan-baseline.json                     # ratchet passes
```

E2E (`npx playwright test <specs>`) builds and starts the app on a fixed port: run your area's specs **once at the end**,
and only if no other worker is running Playwright on this machine (check `pgrep -f playwright`; if busy, wait and retry —
do not change the port).

## Report

`docs/i18n/reports/<id>.md` (English, short): files converted, namespaces created (key counts), remaining scan findings with
reason, «Termini nuovi», «Da rivedere», «Richieste», commands run with results, final commit SHA.
