# U6 — Posta: lettura, elenchi, viste, scrivi, bozze, scrivania di approvazione

**Model:** GPT-6.1 Terra, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u6`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/mail-*.ts` and `tests/unit/i18n-u6*.test.ts`)

```
src/components/mail/client/**   src/components/mail/compose/**   src/components/mail/primitives.tsx
src/app/(app)/posta/**  EXCEPT  src/app/(app)/posta/impostazioni/**  and  src/app/(app)/posta/iscrizioni/**
```

## Area notes

- Read `docs/posta/UX.md` for the screen vocabulary. View names (`MAIL_VIEWS`), categories, priorities, suggested
  actions, draft kinds/statuses via `labels` (W0-B) — if a label you need is missing there, put it in your namespace and
  report it.
- **AI texts**: show `triage.i18n.hr.summary/keyPoints/reason` (S3 adds them) when the viewer is hr, else the Italian
  fields; same for draft `notes`/`notesHr`. Use optional chaining: messages triaged before S3 have no hr fields. Reason
  refs (`reasonRef`) are rendered with `renderRef`.
- Keyboard shortcut help, relative dates («ieri», «2 giorni fa») via Intl `RelativeTimeFormat` with the user locale (check
  `src/components/mail/client/format.ts`, `compose/format.ts`: they hard-code `it-IT`).
- Email bodies, subjects, addresses: data, never translated. Reply/forward quote headers inserted **into the outgoing
  email** («Il giorno … ha scritto:») stay Italian (they go to the customer): mark `// i18n: customer-facing`.
- Server actions in `posta/actions.ts`, `compose-actions.ts`: `userMessage(e, ctx, await getLocale())`.
- SSE events (`/api/posta/eventi`) carry data, not text; if any carries Italian text, report it to S3.

## Extra acceptance

```bash
npx playwright test tests/e2e/posta.spec.ts
```

Size: ≈550 strings, ≈60 files. Report: `docs/i18n/reports/U6.md`.
