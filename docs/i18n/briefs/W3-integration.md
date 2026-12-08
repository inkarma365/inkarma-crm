# W3 — integration, cleanup, Croatian e2e, changelog and Novità

**Model:** GPT-6.1 Terra, medium effort. **Wave 3**, after the R2 fixes are applied on the wave-2 branches.
Works on the **main checkout** `/home/t3code/Desktop/projects/inkarma-crm` on branch `main`, during a short **freeze**
the orchestrator arranges (no other agent thread editing the checkout). Precondition: `git status --porcelain` is empty;
if it isn't, stop and report — never stash or discard other people's changes.
Node: `export PATH=$HOME/.local/node22/bin:$PATH`.

Read: `AGENTS.md`, top of `CHANGELOG.md`, `docs/i18n/PIANO.md`, all reports in `docs/i18n/reports/`, all reviews in
`docs/i18n/reviews/`.

## Tasks

1. **Merge** in this order with `--no-ff`: `i18n/w1`, `i18n/s2`, `i18n/s3`, `i18n/s1`, `i18n/u1` … `i18n/u9` (skip missing
   ones). `main` may have moved since `i18n-base` (other threads' commits): resolve conflicts keeping **both** intents —
   their feature + our extraction; new Italian strings they added stay hard-coded for now (task 4 catches them).
2. **Wire remaining callers**: every optional `locale` parameter added by S1/S2/S3 (see their reports «Richieste» and new
   parameters) is now passed from UI/actions. Apply the R2 small fixes not yet applied. Move «Richieste» for `common` /
   `labels` into those namespaces and dedupe identical keys across namespaces only when the meaning is the same.
3. **Remove compatibility**: legacy `NotifyPayload {title, body}` deleted (all callers use `text`); `UserError` constructor
   with a plain string stays (developer errors) but the scanner flags new user-facing ones.
4. **Scanner to zero**: run `scripts/i18n-scan.ts --verbose`. Strings from commits after `i18n-base` or misses: if ≤ ~60, fix
   them yourself; otherwise stop and ask the orchestrator to run W3-sweep with the list (write it to
   `docs/i18n/reports/W3-leftovers.md`). Regenerate `docs/i18n/scan-baseline.json`: it must contain only files with a
   documented exception. Exclude the public `/health` status page if it is customer-facing (decide from `src/app/health`).
5. **Strict news test**: remove the `n <= 11` limit in `tests/unit/i18n-news.test.ts`; translate any release > 11 in
   `src/i18n/news-hr.ts`.
6. **E2E**: `tests/e2e/global-setup.ts` seeds a third user `hrvat@test.local` with `--locale hr` (adjust `SeedUser`);
   new `tests/e2e/i18n.spec.ts` covering PIANO §4 point 6. Existing specs untouched.
7. **Docs**: `CHANGELOG.md` entry «Croato come seconda lingua» under «Non ancora pubblicato» (migration, APIs, AI change,
   what stays Italian, scanner/ratchet, open questions). `src/domain/news.ts`: new release at the top with the next `n`,
   in simple Italian («Ogni account ha la sua lingua: italiano o croato …», where to change it, that customers keep
   receiving Italian), `adminOnly` item for «Impostazioni › Utenti: scegli la lingua quando crei un account»; and its
   Croatian in `news-hr.ts`. Do not touch published releases.
8. Run everything; commit with clear messages.

## Acceptance

```bash
npx tsc --noEmit -p . && npm run lint && npx vitest run
node --no-warnings scripts/i18n-scan.ts --baseline docs/i18n/scan-baseline.json
npx playwright test            # whole suite, including i18n.spec.ts
npm run build
```

Report: `docs/i18n/reports/W3.md` with merge SHAs, conflicts and how they were resolved, final scanner numbers.
