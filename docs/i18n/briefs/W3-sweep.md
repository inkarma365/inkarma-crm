# W3-sweep — leftover hard-coded Italian after the merge

**Model:** Claude Haiku 5.5, medium effort. Runs only if W3 wrote `docs/i18n/reports/W3-leftovers.md`. Works on `main`
in the main checkout **after W3 has committed** and while the freeze still holds, or in a worktree from `main` if the
orchestrator says so. Node: `export PATH=$HOME/.local/node22/bin:$PATH`.

Read `docs/i18n/briefs/_W2-COMMON.md` (rules on conversion, Croatian, what stays Italian — ownership is replaced by the
list below), `docs/i18n/GLOSSARIO.md`, `docs/i18n/reports/W3-leftovers.md`.

## Owns

Only the files listed in `W3-leftovers.md`, and new/existing namespace files of the matching areas
(`src/i18n/messages/<area>-*.ts`, append keys only, never rename or delete keys).

## Task

Convert each listed finding (catalog key with Italian unchanged + Croatian), or mark it with `// i18n: customer-facing` /
`// i18n: data` when it really must stay Italian (explain each marker in the report). Then regenerate nothing: W3 owns the
baseline. Commit.

## Acceptance

```bash
npx tsc --noEmit -p . && npm run lint && npx vitest run
node --no-warnings scripts/i18n-scan.ts --verbose <the listed files>     # 0 findings
```

Report: `docs/i18n/reports/W3-sweep.md`.
