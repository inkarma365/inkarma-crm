# U3 — clienti, modulo nuovo progetto (intake), indirizzi

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules are part of
this brief.** Repository: `/home/t3code/Desktop/projects/inkarma-crm`; you work in your own worktree on branch
`i18n/u3`. Goal: every text an operator sees in your area is in the catalog with Italian
(unchanged) and Croatian, and renders in the viewer's language.

## Owns (edit only these, plus new `src/i18n/messages/customers-*.ts` and `tests/unit/i18n-u3*.test.ts`)

```
src/components/customer/**   src/components/intake/**   src/components/address/**
src/app/(app)/clienti/**   src/app/api/places/**   src/app/api/customer-documents/**
```

## Area notes

- Intake form: field labels, help texts, client-side validation messages (zod issues via `localizeZodIssue`). The
  `IntakeFieldError` messages thrown by `src/server/intake.ts` are S2's; you only render `userMessage` results.
- Italian-specific fields (Partita IVA, Codice fiscale, PEC, SDI, province): labels translated per glossary; values and
  province names unchanged.
- `draft-store.ts`, `draft-offer.tsx`: «bozza» here is a local form draft → hr «Nacrt» (not the mail «Skica»); note it in
  «Termini nuovi».
- `address/places-suggest`: keep Google Places language as today (Italian addresses).

## Extra acceptance

```bash
npx playwright test tests/e2e/intake.spec.ts tests/e2e/documents.spec.ts tests/e2e/places.spec.ts
```

Size: ≈250 strings, ≈30 files. Report: `docs/i18n/reports/U3.md`.
