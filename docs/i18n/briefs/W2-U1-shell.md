# U1 — shell, Oggi, Novità, PWA, profilo, login, pagine di errore

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u1`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/shell-*.ts` and `tests/unit/i18n-u1*.test.ts`)

```
src/components/shell/**   src/components/today/**   src/components/news/**   src/components/pwa/**
src/components/profile/** src/components/ui/**      src/hooks/**
src/app/(auth)/**   src/app/(app)/page.tsx   src/app/(app)/layout.tsx   src/app/(app)/error.tsx
src/app/(app)/novita/**   src/app/(app)/profilo/**   src/app/(app)/todo/**
src/app/error.tsx   src/app/global-error.tsx   src/app/forbidden.tsx   src/app/~offline/**   src/app/manifest.ts
src/lib/pwa.ts   src/lib/app-badge.ts   src/lib/splash-screens.ts   src/lib/stale-deploy.ts   src/lib/nav-guard.ts
```

## Area notes

- Navigation labels in `src/components/shell/nav-items.ts` (`MAIN_NAV`): keep the data shape, add a `labelKey` and
  render via `t`; bottom bar labels must fit (≤ 10 chars in hr: Danas, Pošta, Projekti, Kalendar).
- Search palette (`search-command.tsx`): UI strings only; result labels come from the server (S2).
- **Novità**: `components/news/**` and `/novita` render `NEWS_HR[n]` when the viewer is `hr` (fallback Italian per item).
- **Login** (pre-auth): locale via `getLocale()` (cookie → Accept-Language). Better Auth error codes → your own keys; never
  reveal whether an email exists.
- `global-error.tsx` replaces the root layout (no provider): read the `crm_locale` cookie client-side and pick the text.
- `~offline` is precached and static: choose the text client-side from the `crm_locale` cookie; Italian in the HTML.
- `manifest.ts`: read the cookie with `cookies()` (check the Next 16 docs for metadata routes) for `name`, `description`,
  `shortcuts[].name`; brand name «inKarma» stays.
- `components/ui/**` (shadcn): only `sr-only` texts like «Chiudi» → `common`.
- `today/mail-card.tsx`, `shell/mail-badge.tsx` are yours (small).

## Extra acceptance

```bash
npx playwright test tests/e2e/shell.spec.ts tests/e2e/today.spec.ts tests/e2e/news.spec.ts tests/e2e/pwa.spec.ts tests/e2e/auth.spec.ts tests/e2e/layout.spec.ts
```

Size: ≈300 strings, ≈60 files. Report: `docs/i18n/reports/U1.md`.
