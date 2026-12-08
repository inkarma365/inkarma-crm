# U5 — Impostazioni (tutte le pagine)

**Model:** GPT-6.1 Terra, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u5`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/settings-*.ts` and `tests/unit/i18n-u5*.test.ts`)

```
src/components/settings/**   src/app/(app)/impostazioni/**   src/app/api/settings/**
```

## Area notes

- Pages: Azienda, Utenti (W1 added the language bits: keep them), Regole, Categorie, Condizioni, Messaggi, Logo, Link,
  Preventivi, Rinnovi, Stato server, plus `settings-nav.tsx`.
- **Categorie**: add the «Nome in croato» field (`labelHr`, column created by W1) to `categories-editor.tsx` and its actions
  (validation via `vmsg`); display `labelHr ?? label` for hr viewers. The server functions in `src/server/categories.ts` are
  S2's: if they don't accept `labelHr`, add the field in your action by calling an exported helper S2 provides — if
  it is not there, write the minimal update in your action file and report it.
- **Messaggi** (customer email templates): the editor chrome is translated; template contents, placeholders `{{…}}`, previews
  stay Italian (customer-facing). Make that visible to an hr user with one short hint («Poruke se šalju klijentima na
  talijanskom.»).
- **Condizioni**: editor translated, the conditions text is customer-facing (Italian).
- `settings-validation.ts` messages are in `src/domain` (S2): you only render them.
- Stato server editor and internal page are operator UI → translate. The public `/health` page is **not** yours.

## Extra acceptance

```bash
npx playwright test tests/e2e/settings.spec.ts tests/e2e/health.spec.ts
```

Size: ≈450 strings, ≈35 files. Report: `docs/i18n/reports/U5.md`.
