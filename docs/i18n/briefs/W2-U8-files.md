# U8 — File, cartelle, condivisioni, trasferimenti

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u8`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/files-*.ts` and `tests/unit/i18n-u8*.test.ts`)

```
src/components/files/**   src/app/(app)/file/**   src/app/api/drive/**   src/app/api/files/**
```

## Area notes

- Byte sizes and dates via `useFormat()` (`components/files/format.ts`, `sort.ts` use `it-IT`: sort with
  `Intl.Collator(INTL_TAG[locale])`).
- Transfer wizard storage descriptions (`transfer-wizard.tsx`, `STORAGE_LABELS`) via `labels` / your namespace.
- Share **pages for recipients** (`/t/…`, `api/t/**`) are customer-facing: not yours, stay Italian. The share dialog
  (operator) is yours; the optional message the operator writes is data.
- Route handlers under `api/drive`, `api/files`: JSON error messages via `userMessage(e, ctx, await getLocale())`.

## Extra acceptance

```bash
npx playwright test tests/e2e/files.spec.ts
```

Size: ≈350 strings, ≈30 files. Report: `docs/i18n/reports/U8.md`.
