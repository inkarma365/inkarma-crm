# W1 — wiring: per-user language, session, layout, errors, formats, notifications (compatible), ratchet

**Model:** GPT-6.1 Terra, medium effort. **Wave 1 — only after gate G1** (PIANO §5: the other threads' work is committed,
tag `i18n-base` exists). Work in **your own git worktree created from `i18n-base`**, on branch `i18n/w1`. Commit your
work there (small commits, conventional messages `feat(i18n): …`; attribution trailer as the orchestrator instructs).

## Read first

`AGENTS.md`, top of `CHANGELOG.md`, `docs/i18n/PIANO.md` (whole), `docs/i18n/GLOSSARIO.md`, `docs/i18n/reports/W0-A.md`
(API of `src/i18n`), `docs/i18n/reviews/R0.md` (fix anything R0 left open in `src/i18n` first). Next.js 16 is not the one
you know: read `node_modules/next/dist/docs/01-app/02-guides/internationalization.md` and the docs of `cookies`, `headers`,
`revalidatePath`, `generateMetadata` under `node_modules/next/dist/docs/01-app/03-api-reference/` before using them.
Node: `export PATH=$HOME/.local/node22/bin:$PATH`.

## Files you own (and only you, in waves 1–2)

`src/db/schema.ts` (only `user`, `project_category`, `project_service` columns), the new `drizzle/<ts>_i18n_locale/`,
`src/lib/auth-core.ts`, `src/lib/session.ts`, `src/lib/format.ts`, `src/lib/zod-it.ts`, `src/app/layout.tsx`,
`src/app/fonts.ts`, `src/server/errors.ts`, `src/server/notify.ts`, `src/server/deps.ts` (only `NotifyPayload`),
`src/server/users.ts`, `src/server/profile.ts`, `src/domain/users.ts` (locale schema only),
`src/app/(app)/impostazioni/actions.ts` (user actions only), `src/app/(app)/impostazioni/utenti/page.tsx`,
`src/components/settings/users-panel.tsx`, `src/components/profile/actions.ts`, new `src/components/profile/language-form.tsx`,
`src/app/(app)/profilo/page.tsx` (only to mount the language form), `scripts/create-user.ts`, `src/i18n/**` (fixes only),
`docs/i18n/scan-baseline.json`, `tests/unit/i18n-*.test.ts`, new unit tests for what you add, `CHANGELOG.md`, `AGENTS.md`.

## Tasks

1. **Schema + migration**: `user.locale text NOT NULL DEFAULT 'it'`; `project_category.label_hr` and
   `project_service.label_hr` nullable text, with Croatian values for the seeded rows (Siti web → Web stranice,
   Marketing → Marketing, AI → AI, Automazione → Automatizacija; services: translate with the glossary) via an `UPDATE …
   WHERE id = …` in the same migration (look at `drizzle/*progetti_unificati*/migration.sql` for the ids). Generate with
   `npm run db:generate` and rename the folder suffix to `i18n_locale`; check the existing unit tests that run migrations.
2. **Better Auth**: `additionalFields.locale = { type: "string", defaultValue: "it", input: false }`. `SessionUser.locale`
   (validated with `isLocale`, fallback `it`). Plug the user locale into `getLocale()` (the hook W0-A described).
3. **Create/change**: `newUserSchema` gains `locale` (enum of `LOCALES`, default `it`); Impostazioni › Utenti: "Lingua" select
   in the add-user form (option labels from `LOCALE_NAMES`, never translated), a language column/badge in the list and an
   admin action to change it (`setUserLocaleAction`, admin-only, re-checked server side). Verify how Better Auth admin
   `createUser` accepts additional fields (`data`), test it. `scripts/create-user.ts --locale it|hr` (default `it`).
4. **Profile**: "Lingua" card (`language-form.tsx`) → `updateLocaleAction(locale)`: validate, update `user.locale`, set the
   `crm_locale` cookie, `revalidatePath("/", "layout")`, then `router.refresh()` on the client. Strings via a new namespace
   `src/i18n/messages/profile-language.ts` (it + hr).
5. **Root layout**: `<html lang={await getUiLocale()}>`, wrap children in `LocaleProvider`. `global-error.tsx` keeps
   working (it has its own `<html>`: leave it to U1). Geist fonts: `subsets: ["latin", "latin-ext"]` (check the option is
   valid for Geist in Next 16's font loader).
6. **Errors**: `UserError` gets optional `ref?: MessageRef`; export `userError(ns, key, params?)` that returns a `UserError`
   whose `message` is the Italian rendering (logs and existing tests unchanged) and whose `ref` is set.
   `userMessage(e, context, locale: Locale = "it")`: ref → `renderRef`; zod → `localizeZodIssue`; generic → `common`
   namespace. `IntakeFieldError` likewise (optional `ref`). Do **not** migrate the ~410 call sites (wave 2 does).
7. **zod**: keep `z.config(z.locales.it())`. Re-export `vmsg` from `src/lib/zod-it.ts` for convenience.
8. **Formats**: `src/lib/format.ts` functions get an optional last parameter `locale: Locale = "it"` delegating to
   `makeFormat`; outputs for `it` unchanged (existing tests prove it).
9. **Notifications (compatible)**: `NotifyPayload` becomes a union: legacy `{ userIds, title, body, url, tag? }` **or**
   `{ userIds, url, tag?, text: (locale: Locale) => { title: string; body: string } }`. `notify()` loads `locale` with the
   users, groups recipients by locale and renders once per locale; push + team email use the recipient's text; the team
   email chrome (`TEAM_FOOTER`, `BUTTON_OPEN_CRM` in `src/server/email/content.ts`) comes from a new namespace
   `src/i18n/messages/email-team.ts` — `teamNotificationEmail` gets a `locale` parameter (S1 owns the rest of that file in
   wave 2; you only add the parameter with default `it`). Legacy payloads keep working (Italian to everyone).
10. **Ratchet on**: generate `docs/i18n/scan-baseline.json` with `scripts/i18n-scan.ts --write-baseline` at the end of your
    work and enable `tests/unit/i18n-scan.test.ts` (remove the skip).
11. **AGENTS.md**: add the rule from PIANO §8 verbatim. **CHANGELOG.md**: entry under «Non ancora pubblicato»
    («Lingua per utente (italiano/croato) — fondamenta»: migration name, new fields, cookie, API, what is not translated yet).
    No `news.ts` entry yet (W3 writes it when the colleague can actually use Croatian).

## Out of scope

Translating screens other than users/profile language bits; changing callers of `fireNotify`; anything in `src/components`
except the two files above.

## Acceptance

```bash
export PATH=$HOME/.local/node22/bin:$PATH
npx tsc --noEmit -p .
npm run lint
npx vitest run                                   # whole unit suite green, no existing assertion edited
node --no-warnings scripts/i18n-scan.ts --baseline docs/i18n/scan-baseline.json
npx playwright test tests/e2e/auth.spec.ts tests/e2e/settings.spec.ts tests/e2e/shell.spec.ts   # Italian unchanged
```

Plus new unit tests: `notify` groups by locale (fake push/mailer, one it + one hr user); `userMessage` with ref/zod in hr;
`createUser` stores the locale; migration test applies on an empty DB and on a DB with existing users (locale `it`).

## Report

`docs/i18n/reports/W1.md`: what changed, commit SHAs, migration name, exact APIs for wave-2 workers (`userError`,
`userMessage(e, ctx, locale)`, `NotifyPayload.text`, `teamNotificationEmail(locale)`), anything they must know.

## Added after review R0 (docs/i18n/reviews/R0.md) — mandatory

- `src/proxy.ts`: set `NEXT_PATH_HEADER` (`x-crm-path`) on **every** request, public ones included, overwriting any
  client-supplied value. Today public paths get no header, so customer pages would not stay Italian (F1).
- Root layout: use `isCustomerPath` (not `isPublicPath`) and pass `persist={false}` to `LocaleProvider` on customer paths (F2).
- Replace the `setUserLocaleResolver` module-level setter with a wiring that works across Next's separate server module
  graphs, e.g. `src/i18n/server.ts` importing the session reader directly (F7). Test the order user → cookie →
  Accept-Language → it.
- `src/i18n/messages/labels.ts` pulls domain, component and server modules into client bundles (F12): move the label maps to
  small domain files where that is cheap.
