# U4 — calendario, servizi, domini, rinnovi

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u4`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/calendar-*.ts` and `tests/unit/i18n-u4*.test.ts`)

```
src/components/calendar/**   src/components/service/**   src/components/domain/**
src/app/(app)/calendario/**  src/app/(app)/domini/**    src/app/(app)/rinnovi/**
src/domain/calendar.ts
```

## Area notes

- `src/domain/calendar.ts` uses `date-fns` `format(..., { locale: it })`: add an optional `locale: Locale = "it"`
  parameter and use `makeFormat(locale).dateFnsLocale`; callers in your area pass `useLocale()`. Week starts Monday in both.
  Month/day names must come from date-fns/Intl, never from the catalog.
- Event kinds via `labels`. Event dialog, month/week views, job events.
- Services/renewals: billing periods and kinds via `labels`; amounts via `useFormat().euro`.
- Domains: expiry wording «Istek»; DNS/SSL terms untranslated.
- Customer renewal **email templates** are not here (U5/customer-facing).

## Extra acceptance

```bash
npx playwright test tests/e2e/calendar.spec.ts
```

Size: ≈350 strings, ≈35 files. Report: `docs/i18n/reports/U4.md`.
