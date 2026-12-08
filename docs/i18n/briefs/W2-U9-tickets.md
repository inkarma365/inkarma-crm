# U9 — Assistenza: scrivania interna dei ticket

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u9`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/tickets-*.ts` and `tests/unit/i18n-u9*.test.ts`)

```
src/app/(app)/assistenza/**   src/components/tickets/**   (adjust to the real paths at gate G1; list them in your report)
```

## Area notes

- Run only if the Assistenza desk exists at gate G1 (see `docs/assistenza/DESIGN.md`). Otherwise the orchestrator skips this
  brief and the ratchet + AGENTS.md rule make the Assistenza thread produce translatable text.
- Ticket statuses/categories/priorities/sentiment via `labels` (operator variants only).
- Everything the **customer** reads (portal `/tickets/…`, replies, canned answers `ticket_canned`, confirmation emails)
  stays Italian. Internal notes are data.
- AI summary/sentiment shown to operators: same pattern as the mail triage (hr fields from S3 when present).
- SLA texts («scade tra 2 ore») via `Intl.RelativeTimeFormat` + `t.plural`.

## Extra acceptance

```bash
npx playwright test tests/e2e/assistenza.spec.ts  # if it exists
```

Size: ≈300 strings, ≈30 files (estimate before the module is finished). Report: `docs/i18n/reports/U9.md`.
