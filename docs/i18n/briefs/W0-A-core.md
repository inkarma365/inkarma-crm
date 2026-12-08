# W0-A — i18n core module, catalog tests, hard-coded-text scanner

**Model:** GPT-6.1 Terra, medium effort. **Wave 0 — starts immediately.** Works in the **shared checkout**
`/home/t3code/Desktop/projects/inkarma-crm` (other agents are editing other files there right now).

## Context

The CRM (Next.js 16.4.6 App Router, React 19, TypeScript, zod 4, drizzle on node:sqlite, better-auth) is hard-coded
Italian. We are adding Croatian (`hr`) as a per-user language. Read `docs/i18n/PIANO.md` (Italian; §3.2 is the API
contract you implement) and `AGENTS.md`. Read `node_modules/next/dist/docs/01-app/02-guides/internationalization.md`
("Localization" part only: we do NOT use a `[lang]` route segment). Use Node from `~/.local/node22/bin`
(`export PATH=$HOME/.local/node22/bin:$PATH`); system node is too old.

## Hard rules

- **Create new files only.** Do not modify any existing file (not `package.json`, not `tsconfig.json`, not
  `src/lib/*`, not `CHANGELOG.md`, not `AGENTS.md`). Do not commit. Do not run `git add`, `git stash`, `git checkout`.
- No new npm dependencies. Use `Intl`, `react`, `zod`, `date-fns` (already installed), `typescript` (devDependency) for the scanner.
- Other agents' uncommitted work may make the whole-project `tsc` fail; judge only errors in files you own.

## Files you own (create)

```
src/i18n/locales.ts  src/i18n/define.ts  src/i18n/translate.ts  src/i18n/format.ts  src/i18n/ref.ts
src/i18n/zod.ts      src/i18n/server.ts  src/i18n/client.tsx    src/i18n/messages/common.ts
scripts/i18n-scan.ts
tests/unit/i18n-core.test.ts  tests/unit/i18n-catalog.test.ts  tests/unit/i18n-scan.test.ts
docs/i18n/reports/W0-A.md
```

Not yours: `src/i18n/news-hr.ts`, `src/i18n/messages/labels.ts`, `tests/unit/i18n-news.test.ts` (W0-B writes them in
parallel, using your API — publish `define.ts` and `translate.ts` first and keep their exported names stable).

## What to build

1. **`locales.ts`** (no imports from Next or the DB; usable everywhere, also by `scripts/*.ts` run with node type stripping, so
   use relative imports with explicit `.ts` extension inside `src/i18n` where a script imports it):
   `LOCALES = ["it","hr"] as const`, `type Locale`, `DEFAULT_LOCALE = "it"`, `isLocale(x): x is Locale`,
   `INTL_TAG: Record<Locale,string> = {it:"it-IT", hr:"hr-HR"}`, `LOCALE_NAMES = {it:"Italiano", hr:"Hrvatski"}`,
   `LOCALE_COOKIE = "crm_locale"`, `localeFromAcceptLanguage(header: string|null): Locale` (`hr`, `hr-HR`, q-values honoured;
   anything else → `it`).
2. **`define.ts`**: `plural(forms)` returns a branded object (`{ [PLURAL]: true, ...forms }`); Italian forms `{one, other}`,
   Croatian forms `{one, few, other}`. `type Translation<T>`: maps every string leaf to `string`, every Italian plural to a
   Croatian plural, recurses into nested objects; **exact keys** (missing or extra keys are compile errors).
   `defineMessages<const T>(name: string, it: T, hr: Translation<T>): Namespace<T>` → `{ name, it, hr }` frozen.
3. **`translate.ts`**: `tFor(ns, locale)` returns `t` where `t(key, params?)` accepts only dot-path keys of string leaves
   (type-level), interpolates `{name}` (missing param: leave `{name}` and `console.warn` outside production);
   `t.plural(key, count, params?)` accepts only plural keys and uses `Intl.PluralRules(INTL_TAG[locale])`, `count` is
   injected as `{count}` formatted with the locale's number format. Fallback: hr value empty → it value. Keep the key types
   cheap for the compiler (namespaces will hold up to ~400 keys each).
4. **`ref.ts`**: `type MessageRef = { ns: Namespace<any>; key: string; params?: Record<string, string|number> }`,
   `renderRef(ref, locale)`; helper `ref(ns, key, params)` typed like `t`.
5. **`format.ts`**: `makeFormat(locale)` → `{ date, time, when, dateTime, euro, number, bytes, list, dateFnsLocale }`, exactly
   matching `src/lib/format.ts` output for `it` (read it: Europe/Rome, `useGrouping: "always"` for euro, `when` = "dd/MM/yyyy
   alle HH:mm"); for `hr` use `hr-HR` Intl output and "u" instead of "alle". `dateFnsLocale` from `date-fns/locale` (`it`/`hr`).
6. **`zod.ts`**: `vmsg(ns, key, params?)` returns the **Italian** rendered string and records it in a module-level
   `Map<string, MessageRef>` (bounded: only register when `params` is undefined or the map has < 5000 entries).
   `localizeZodIssue(issue, locale)`: `it` → `issue.message`; `hr` → registered? render hr; otherwise
   `z.locales.hr().localeError(issue)` (zod 4 API: check `node_modules/zod/v4/locales/hr.d.ts`), falling back to `issue.message`.
7. **`server.ts`** (`import "server-only"` only if the package is resolvable; otherwise a comment — do not add deps):
   `getLocale = cache(async () => ...)` with order: **user locale resolver** → cookie `crm_locale` → `Accept-Language` → `it`.
   The user part must be pluggable because `SessionUser.locale` does not exist yet (W1 adds it): export
   `setUserLocaleResolver(fn: () => Promise<Locale|null>)` **or** read it lazily from a function W1 will fill; document the
   choice in your report. `getUiLocale()`: returns `"it"` when the header `x-crm-path` (see `src/lib/safe-next.ts`
   `NEXT_PATH_HEADER`) is a public customer path (`isPublicPath` from `src/lib/public-paths.ts` — import, don't modify),
   else `getLocale()`. `getT(ns)`, `getFormat()`.
8. **`client.tsx`** (`"use client"`): `LocaleProvider({ locale, children })` (also writes the `crm_locale` cookie,
   `path=/; max-age=1 year; samesite=lax`, when `document.cookie` differs), `useLocale()`, `useT(ns)` (memoised),
   `useFormat()`. Outside a provider: `it`.
9. **`messages/common.ts`**: namespace `common` with the shared vocabulary from `docs/i18n/GLOSSARIO.md` sections
   «Azioni comuni» (+ «Salvato», «Caricamento…», «Nessun risultato», the generic error
   `Operazione non riuscita. Riprova tra poco.` exactly as in `src/server/errors.ts`). ~40 keys. Italian text must match the
   app's existing wording; grep the codebase for the most frequent forms.
10. **Tests** (vitest, `tests/unit/`; look at existing tests for style; run with `npx vitest run tests/unit/i18n-`):
    - `i18n-core.test.ts`: interpolation, plurals for hr 1/2/5/11/21/22/25/1.5 and it 1/2, fallback, `localeFromAcceptLanguage`,
      `makeFormat("it")` equals `src/lib/format.ts` outputs for a few dates/amounts, `hr` formats, `localizeZodIssue`
      (registered custom message; built-in `too_small` in hr), `renderRef`. Type-level checks with `// @ts-expect-error`
      for a wrong key and for an hr object missing a key.
    - `i18n-catalog.test.ts`: discovers every `src/i18n/messages/*.ts` with `import.meta.glob` or `fs.readdirSync` + dynamic
      import, and for each namespace checks: identical key sets; identical `{placeholder}` sets per leaf and per plural form;
      hr plurals have one/few/other; no empty strings; hr ≠ it unless the value is in an exported allowlist
      (`SAME_OK`: brand and technical words: inKarma, CRM, Email, OK, PDF, ICS, URL, IMAP, SMTP, AI, Marketing, Online, Status,
      Brief, Newsletter, Google Calendar, …); hr values don't contain typical Italian words
      (regex on ` il `, ` della `, ` degli `, ` non `, ` per `, `progett`, `client`, `salva`, `annulla`, ` è `).
    - `i18n-scan.test.ts`: runs the scanner in **ratchet** mode against `docs/i18n/scan-baseline.json`; while that file does
      not exist the test is `it.skip`-ped with a clear message (W1 creates the baseline and enables it).
11. **`scripts/i18n-scan.ts`** (run: `node --no-warnings scripts/i18n-scan.ts [--json] [--baseline <file>] [--write-baseline <file>] [paths…]`):
    parse every `.ts/.tsx` under `src/` with the TypeScript compiler API and report Italian-looking user text **not** passed
    through `t(...)`/`t.plural(...)`/`vmsg(...)`/`ref(...)`/`userError(...)`: JSX text; string literals and no-substitution
    templates in JSX attributes `title, placeholder, aria-label, alt, label, description, tooltip, emptyText`; first argument of
    `toast`, `toast.success|error|info|warning|message`; `new UserError("…")`; string arguments to zod `.min/.max/.refine/.regex`
    and `{ error: "…" }`/`{ message: "…" }`; object properties `label|title|message|error|description|text|placeholder|hint`
    whose value is a phrase; `export const X = "…"` phrases. "Italian-looking": contains a letter and either a space between
    words, an accented vowel, or is a capitalised word of ≥ 3 letters — tune to keep false positives low (ignore CSS classes,
    URLs, paths, MIME types, identifiers, `console.*`, `throw new Error` (developer errors), test ids, `className`).
    Exclusions (customer-facing or non-UI): `src/app/s/**`, `src/app/firma/**`, `src/app/t/**`, `src/app/preventivo/**`,
    `src/components/public/**`, `src/components/signature/**`, `src/pdf/**`, `src/domain/default-templates.ts`,
    `src/domain/default-conditions.ts`, `src/server/ai/prompts/**`, `src/server/receipt-email.ts`, `src/i18n/**`, `src/db/**`
    — keep the list in one exported constant with a comment per entry, so W1/W3 can adjust it. A node is also skipped
    when the line above it (or the enclosing statement's leading comment) contains `i18n: customer-facing` or
    `i18n: data` — the explicit, greppable marker workers use for Italian that must stay Italian. Output: per-file counts and,
    with `--verbose`, `file:line text`. Ratchet mode exits 1 when any file's count is higher than the baseline or a file not
    in the baseline has findings, printing those findings.

## Acceptance

```bash
export PATH=$HOME/.local/node22/bin:$PATH
npx vitest run tests/unit/i18n-core.test.ts tests/unit/i18n-catalog.test.ts tests/unit/i18n-scan.test.ts
npx tsc --noEmit -p . 2>&1 | grep -E '^(src/i18n|scripts/i18n-scan|tests/unit/i18n)' ; test $? -eq 1   # no errors in your files
npx eslint src/i18n scripts/i18n-scan.ts tests/unit/i18n-*.test.ts
node --no-warnings scripts/i18n-scan.ts | tail -20        # prints a plausible total (expect several thousand findings)
git status --porcelain | grep -v '^??' | grep -E 'src/i18n|scripts/i18n|tests/unit/i18n' ; test $? -eq 1   # you modified no tracked file
```

## Report

Write `docs/i18n/reports/W0-A.md` (English): API summary with signatures, the user-locale hook design for W1, scanner
total and top 20 files by count, known false positives, anything left open.
