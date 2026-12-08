# U7 — Posta: impostazioni (caselle, procedura guidata, accessi, AI, knowledge base, skill, regole, budget) e iscrizioni

**Model:** GPT-6.1 Terra, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u7`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/mailset-*.ts` and `tests/unit/i18n-u7*.test.ts`)

```
src/components/mail/settings/**   src/components/mail/subscriptions/**
src/app/(app)/posta/impostazioni/**   src/app/(app)/posta/iscrizioni/**
```

## Area notes

- Wizard «Prova connessione»: IMAP/SMTP error texts come from the server (S3) via `userMessage`; render only.
- Rule editor: conditions/actions labels via `labels` or your namespace; sentence-like rule summaries («Se il mittente
  contiene … sposta in …») must be one key per sentence shape with placeholders, not concatenated fragments.
- Knowledge base / skills: user content stays as is; the UI around it is translated. Model names and prices: data.
- Budget/costs: `useFormat()` numbers; `$` amounts keep the USD sign, formatted with the user locale.
- Subscriptions: statuses and unsubscribe methods via `labels`; counts via `t.plural`.

## Extra acceptance

```bash
npx playwright test tests/e2e/posta.spec.ts
```

Size: ≈500 strings, ≈40 files. Report: `docs/i18n/reports/U7.md`.
