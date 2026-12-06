# Rules shared by agents B, C and D

- Repo: `/home/t3code/Desktop/projects/inkarma-crm`. In every shell first run
  `export PATH=$HOME/.local/node22/bin:$PATH` (system node 18 does not work).
- Read completely before editing: `AGENTS.md`, `docs/progetti-agenzia/DESIGN.md` (the contract),
  `docs/progetti-agenzia/A-report.md` (what agent A built: new types, functions, migration), the
  top of `CHANGELOG.md`.
- Stack: Next.js 16 App Router (`params`/`searchParams` are Promises), React 19, Drizzle on
  node:sqlite (sync `.get/.all/.run`), zod 4 from `@/lib/zod-it`, Tailwind 4 + shadcn/ui, vitest.
  Dates: Rome day keys `YYYY-MM-DD` (`src/domain/rome-time.ts`), money in integer cents.
- UI and email text in Italian, addressing the customer with «Lei»; code comments in English.
  Never «pratica», «dispositivo», «riparazione», «recupero dati», «riconsegna», «custodia»,
  «seriale», «Dataflow» in anything a user sees.
- The repo is public: no secrets, passwords, server addresses or personal emails in code, tests or
  docs (example addresses: `cliente@example.com`).
- **Three agents work at the same time in this checkout** (B: project UI, C: emails, D: PDFs,
  conditions, branding). Edit **only** the files your prompt gives you. If you need a change in a
  file you don't own, don't make it: describe it precisely in your final report. `npx tsc --noEmit`
  may show errors in other agents' files while they work: judge only yours
  (`npx tsc --noEmit 2>&1 | grep -E "<your paths>"`).
- Do not run `npm run build`, `next build`, `next dev` or Playwright (the e2e server wipes data and
  would collide with the others); the coordinator runs them at the end. Do not commit. Do not start
  subagents.
- Done = your files compile, `npx eslint <your files>` is clean, your vitest files pass
  (`npx vitest run <files>`). Final report in English, concise: files changed/added/deleted,
  decisions DESIGN did not cover, requested changes in files you don't own, anything unfinished.
