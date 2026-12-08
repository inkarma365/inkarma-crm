# U2 — progetti (elenco, scheda, modifica, stati, preventivo, firma)

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u2`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/jobs-*.ts` and `tests/unit/i18n-u2*.test.ts`)

```
src/components/job/**   src/app/(app)/progetti/**   src/app/(app)/w/**   src/app/api/jobs/**
```

## Area notes

- Status names via `labels` (`status.<key>`); status menu, status toast, timeline («ha cambiato lo stato…») with
  `{placeholders}` — the timeline reads `status_event` keys, so render labels at display time.
- «Fermo da {n} g» and similar counters → `t.plural`; dates via `useFormat()`.
- Quote card / signature card: the **operator UI** is translated; the texts that go to the customer (email preview,
  WhatsApp message text in `whatsapp-button.tsx`, the public link page) stay Italian — keep them in Italian literals and add
  `// i18n: customer-facing` above so the scanner baseline exception is explicit.
- `api/jobs/**` produce customer PDFs: translate only the JSON/HTTP error messages an operator sees.
- `progetti/nuovo` page is yours, but the intake form components are U3: only page-level strings here.

## Extra acceptance

```bash
npx playwright test tests/e2e/job.spec.ts tests/e2e/edit.spec.ts tests/e2e/quote-link.spec.ts tests/e2e/signature.spec.ts
```

Size: ≈400 strings, ≈30 files. Report: `docs/i18n/reports/U2.md`.
