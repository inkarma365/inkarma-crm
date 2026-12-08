# R0 — review of wave 0 (i18n core, labels, news)

**Model:** Claude Sonnet 5.5. **Read-only review**: do not edit files; write findings to `docs/i18n/reviews/R0.md`.
Repository: `/home/t3code/Desktop/projects/inkarma-crm` (shared checkout; many unrelated uncommitted changes from other
agents — review only the files listed below). Node: `export PATH=$HOME/.local/node22/bin:$PATH`.

## Read

`docs/i18n/PIANO.md` (contract, Italian), `docs/i18n/GLOSSARIO.md`, `docs/i18n/briefs/W0-A-core.md`,
`docs/i18n/briefs/W0-B-labels-news.md`, reports `docs/i18n/reports/W0-A.md`, `W0-B.md`.

## Files under review

`src/i18n/**`, `scripts/i18n-scan.ts`, `tests/unit/i18n-*.test.ts`.

## Checklist

1. Only new files: `git status --porcelain` shows no tracked file modified by these workers (compare with the briefs).
2. API matches PIANO §3.2 / brief exactly (names, signatures); `Translation<T>` really rejects missing **and** extra keys and
   wrong plural shapes — write a scratch file under the session scratchpad (not in the repo) with `@ts-expect-error` cases
   and run `npx tsc --noEmit` on it if needed.
3. Key typing cost: `npx tsc --noEmit --extendedDiagnostics` — note check time; a namespace with 400 keys must not blow up.
4. `t.plural` correct for hr (1, 2, 4, 5, 11, 12, 21, 22, 25, 101, 1.5) and it.
5. `makeFormat("it")` is byte-identical to `src/lib/format.ts` (incl. narrow no-break spaces from Intl).
6. `getLocale` order; `getUiLocale` on public paths; no request APIs imported by code that workers will call; `client.tsx`
   doesn't import server code; the cookie write is safe (`samesite=lax`, `path=/`).
7. `localizeZodIssue`: registry bounded; hr built-in messages work with zod 4's actual API.
8. Scanner: run it; sample 30 findings for false positives/negatives (pick files in `src/components/mail`,
   `src/components/settings`, `src/server`). Customer paths excluded as listed in PIANO §3.3. Ratchet semantics correct.
9. Tests pass and would fail when they should (mutate a scratch copy mentally or in the scratchpad, not in the repo).
10. Croatian: `labels.ts` and `news-hr.ts` against the glossary (terms, ti-form, no gendered user forms, č/ć/đ/š/ž, „…“
    quotes, plural forms). List every wrong or doubtful string with a proposed fix.

## Output

`docs/i18n/reviews/R0.md`: verdict (PASS / PASS WITH FIXES / FAIL), then findings ordered by severity, each with
file:line, problem, concrete fix. Final line: the commands you ran and their result.
