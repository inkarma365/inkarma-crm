# Orchestrator rules — these OVERRIDE the other briefs where they differ

## Where you work

- **Only** in `/home/t3code/.t3/worktrees/inkarma-crm/i18n-hr` (branch `i18n/hr`). `cd` there first and use absolute paths
  under it. Never read-modify-write anything in `/home/t3code/Desktop/projects/inkarma-crm`: other people are working there.
- The gate G1 and "your own worktree / branch" instructions in the briefs are replaced by this: **all i18n workers share this
  one worktree**, with disjoint file ownership. Several of you run at the same time.
- Node: `export PATH=$HOME/.local/node22/bin:$PATH`. `node_modules` is installed and route types are generated.
- Do not copy or create any `.env*` file. Never send real email or call external services.

## Git

**No git command that writes**: no `add`, `commit`, `stash`, `checkout`, `restore`, `reset`, `clean`, `rebase`, `switch`.
Another worker's uncommitted work is in the same tree and those commands destroy it. Read-only `status`, `diff`, `show`,
`log` are fine. The orchestrator commits. If you need to undo your own edit, edit the file back.

## Checks

Baseline before any of you started (not yours to fix): `tsc` clean; 2 failing tests in `tests/unit/quote.test.ts`
("approvato email", "business customer reads the net"); `email-senders` and `tickets-antibot` can time out under load;
1 eslint error in `src/components/settings/quote-settings-form.tsx`.

The machine has little free RAM and several of you are running, so:
- type check: `npx tsc --noEmit -p . 2>&1 | grep <your paths>` — errors in files you do not own may be another worker's work
  in progress; never "fix" them.
- tests: run **only the unit test files related to your area** plus `tests/unit/i18n-*`; never the whole suite.
- **no Playwright, no `next build`, no `next dev`**. The orchestrator runs them at the end. This replaces every e2e
  acceptance line in the briefs. Still read the e2e specs of your area (`tests/e2e/`) to know which Italian texts they assert.
- eslint on your own paths only.

## Quality bar

- Italian output must stay **byte-identical**. Copy strings, never retype or "improve" them.
- Convert **every** operator-facing string in your files. The scanner is a help, not proof: it misses some forms. Read each
  file you own from top to bottom.
- Do not leave a half-converted file. If you run short, finish the file you are on and list the untouched ones in your report.
- A `"use client"` boundary matters: client components use `useT`, server components `await getT`. Never pass a `t` function
  as a prop from a server component to a client component (it cannot be serialized); pass strings or let the client call `useT`.
- Write readable code: one entry per line in catalogs, normal formatting. No minified one-line modules.
- Do not start subagents.

## Your final message

Short: files converted, namespaces and key counts, leftover scanner findings with the reason, checks run with their real
results, anything not done. Also write the report file your brief names under `docs/i18n/reports/`.

## Timing: W1 runs at the same time as the first area workers

`_W2-COMMON.md` mentions `reports/W1.md`, `profile-language.ts` and `language-form.tsx`: they may not exist yet. Do not wait.
The API you need is already in `src/i18n/` (see `docs/i18n/reports/W0-A.md`): `getT`, `getLocale`, `getFormat` from
`@/i18n/server`; `useT`, `useLocale`, `useFormat` from `@/i18n/client`; `defineMessages`, `plural` from `@/i18n/define`;
`userError`-free UI code only needs `userMessage(e, ctx, await getLocale())` — W1 is adding that third parameter right now,
so write it that way and ignore a temporary "expected 2 arguments" type error. `src/lib/format.ts` functions are gaining an
optional last `locale` argument. Never edit W1's files (listed in `W1-wiring.md`); if one of them is inside your globs,
W1 owns it.
