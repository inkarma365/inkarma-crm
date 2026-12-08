# R3 — final review before deploy

**Model:** Claude Sonnet 5.5. Read-only on source; write `docs/i18n/reviews/R3.md`. Main checkout, branch `main`, after
W3 (and W3-sweep). Node: `export PATH=$HOME/.local/node22/bin:$PATH`.

Read `docs/i18n/PIANO.md`, `docs/i18n/reports/W3.md`, the R2 reviews (check every FAIL/fix was addressed).

## Checklist

1. Whole suite: `npx tsc --noEmit -p .`, `npm run lint`, `npx vitest run`, `npx playwright test`, `npm run build` — all green.
2. Scanner: `docs/i18n/scan-baseline.json` contains only documented exceptions; ratchet test active.
3. Migration: applies on a copy of a realistic DB (existing users get `it`); rollback is not needed (additive columns).
4. The user's requirements, end to end, as a Croatian operator:
   - an admin creates an account choosing «Hrvatski» (Impostazioni › Utenti) — also via `scripts/create-user.ts --locale hr`;
   - the Croatian operator logs in and sees menu, Oggi, Progetti, Calendario, Posta, File, Profilo in Croatian; can switch
     language in Profilo;
   - when the Italian operator assigns them a project / an appointment / a task, the push and the team email arrive in
     Croatian; the Italian operator's own notifications stay Italian;
   - Novità shows Croatian; the ICS feed and Google Calendar descriptions of the hr user are Croatian;
   - Posta: summaries/reasons in Croatian on mailboxes the hr user can access; Italian operators still see Italian;
   - customer emails, `/s/`, `/firma/`, `/t/`, `/preventivo-`, PDFs remain Italian.
5. AGENTS.md contains the PIANO §8 rule; CHANGELOG and the new Novità release exist (with Croatian), published releases untouched.
6. Security: locale cannot be set through Better Auth generic endpoints; admin-only language change enforced server side.
7. Open questions of PIANO §7: list which defaults were applied, so the orchestrator can confirm them with the user.

Output: verdict (READY / READY WITH NOTES / NOT READY), findings, commands with results.
