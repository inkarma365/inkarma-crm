# R2 — wave-2 reviews (three Sonnet 5.5 reviewers, in parallel)

Each reviewer is **read-only** on source: it writes only its review file `docs/i18n/reviews/R2-<kind>.md` (uncommitted,
in its own scratch worktree). Inputs: the wave-2 branches `i18n/u1 … i18n/u9`, `i18n/s1 … i18n/s3`, base `i18n/w1`; the
reports `docs/i18n/reports/<id>.md` on each branch. Node: `export PATH=$HOME/.local/node22/bin:$PATH`. Read
`docs/i18n/PIANO.md`, `docs/i18n/GLOSSARIO.md`, `docs/i18n/briefs/_W2-COMMON.md` and the brief of each branch first.

To review all branches together, create a scratch worktree from `i18n/w1` and merge every wave-2 branch into it
(`git merge --no-ff`); a conflict means an ownership violation — record it (branches and files) and continue with the
others. Never push or modify the real branches.

Output format for all three: verdict per branch (PASS / PASS WITH FIXES / FAIL), findings by severity with
`branch file:line`, problem, concrete fix (exact replacement string for translations), and the commands run with results.
Fixes are applied by the original worker (orchestrator sends them back) or by W3 if small.

---

## R2-code — correctness and architecture

Checklist:
1. Ownership: `git diff --name-only i18n/w1..i18n/<id>` ⊆ the brief's "Owns" + own namespaces/tests/report.
2. No existing test modified (`git diff i18n/w1..i18n/<id> -- tests/` only adds files).
3. Italian byte-identical: for each branch, extract the Italian side of new namespaces and confirm every string existed
   verbatim in `i18n/w1` source (script it: for each `it` leaf without `{…}`, `git grep -F` in `i18n/w1`); list misses.
4. Locale source correct: UI uses the viewer's locale; worker code (`src/server/**`, `src/domain/**`) never imports
   `src/i18n/server.ts`/`client.tsx`; notifications use the **recipient's** locale (S1, S3); ICS/Google use the owner's.
5. No client component imports server-only modules; no namespace imported into a client bundle that drags server code.
6. Exported signatures unchanged or extended with defaulted optional params (grep callers).
7. Plurals via `t.plural`; no concatenated translated fragments; dates/numbers via format helpers; no `it-IT` left in
   operator UI (`git grep -n '"it-IT"'`).
8. AI (S3): request byte-identical when no hr user; hr fields optional everywhere; fake LLM updated; costs noted.
9. Customer-facing paths untouched (`git diff i18n/w1..HEAD -- src/app/s src/app/firma src/app/t src/app/preventivo src/components/public src/pdf` empty, apart from markers).
10. On the merged scratch tree: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, scanner ratchet.

## R2-hr — Croatian language quality

Checklist (read every `hr` value in `src/i18n/messages/*.ts` and `src/i18n/news-hr.ts`; ≈5.000 strings — sample is not
enough for short labels, read them all; long help texts may be sampled at ≥ 30% per namespace):
1. Glossary terms used consistently across namespaces (build a term → variants table from the catalogs; flag variants).
2. Grammar: cases after prepositions, agreement, aspect of verbs in buttons (perfective: «Spremi», «Pošalji»), word order.
3. Register: informal ti, no formal Vi mixed in; no gendered forms referring to the user.
4. Plurals: forms correct for 1/2/5/21; `{count}` present.
5. Placeholders positioned so the inflection still works (`{name}` in nominative or after a governing noun).
6. Diacritics (č ć đ š ž), „…“ quotes, capitalisation, no Italian left (` il `, `della`, `progetto`…), no Serbian/Bosnian
   variants (ekavica, «tačno», «sedmica», «korisnik» ok but «nalog» → «račun» etc.).
7. Length: bottom-nav ≤ 10 chars, buttons ≤ ~18 chars (list overflows with exact strings).
8. Meaning: spot-check 100 random strings against the Italian for mistranslations (status names, money, dates, «bozza»
   form-draft vs mail-draft, «annulla» cancel vs undo).
Also: merge the «Termini nuovi» of all reports into a proposed patch for `docs/i18n/GLOSSARIO.md` (write it as a section of
your review, do not edit the glossary).

## R2-cov — coverage and regressions

Checklist:
1. Run `node --no-warnings scripts/i18n-scan.ts --verbose` on the merged tree; for each remaining finding decide: missed
   (assign to the owning branch), legitimate exception (customer-facing / data — has the marker?), false positive (scanner fix
   for W3). Target: zero unexplained findings.
2. Grep beyond the scanner: `aria-label=`, `placeholder=`, `title=`, `toast(`, `confirm(`, `alert(`, `metadata`,
   `generateMetadata`, `new Intl`, `toLocale`, `date-fns`, `UserError(`, `Error("` with Italian text reachable by users, SSE
   payloads, JSON error bodies in `src/app/api/**`.
3. Notifications inventory (PIANO §3.3 rows 5–7): every `fireNotify`/`notify(` call uses `text:`; list any legacy payload left.
4. Run the full e2e suite once on the merged tree (`npx playwright test`) — all existing specs must pass in Italian.
5. Manual smoke as an hr user (create one with `node --no-warnings scripts/create-user.ts --locale hr …` against the e2e
   data dir or a scratch `DATA_DIR`): log in, open each main menu page, open one dialog per area, take note of any Italian
   seen. If you can drive a browser use Playwright scripts in the scratchpad; otherwise rely on a quick ad-hoc spec in the
   scratchpad (not committed).
6. Customer pages opened by an hr user stay Italian (`/s/…`, `/preventivo-…`).
