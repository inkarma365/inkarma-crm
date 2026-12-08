# Agent E — integration, e2e, docs

Read `docs/assistenza/prompts/_comune.md`, `docs/assistenza/DESIGN.md` and **all** reports in
`docs/assistenza/reports/` (A, B, C, D). You run alone after them. You may edit any file of the module
(`src/**/tickets/**`, `src/app/tickets/**`, `src/app/(app)/assistenza/**`,
`src/app/(app)/impostazioni/assistenza/**`, `src/app/api/assistenza/**`, `src/components/tickets/**`,
the shared files the earlier agents touched for this module), plus `CHANGELOG.md`, `src/domain/news.ts`,
`docs/deploy.md`, `.env.example`, `playwright.config.ts` (env for the web server only, additively) and
`tests/e2e/tickets.spec.ts` (new).

## Steps

1. **Reconcile the contracts**: apply every «requested change in files I don't own» from the reports;
   fix signature mismatches between B/C/D and A (grep the imports); remove dead stubs. `npx tsc
   --noEmit` must be clean for the whole repo (if errors remain in files unrelated to this module, list
   them in your report and leave them).
2. `npx eslint` on all module files, `npx vitest run` whole suite green.
3. **Build**: `npm run build` must succeed (fix module issues; standalone output tracing for any file the
   module reads at runtime).
4. **E2E** `tests/e2e/tickets.spec.ts` (read `playwright.config.ts`, `tests/e2e/helpers.ts`, an existing
   spec like `public.spec.ts`, and memory note: Playwright needs `LD_LIBRARY_PATH=$HOME/.local/pw-libs`;
   only the desktop project runs). Env for the web server: `MAIL_TRANSPORT=outbox`,
   `OPENROUTER_TRANSPORT=fake`, `TICKET_DNS=fake`, plus whatever the mail module e2e uses
   (`MAIL_IMAP_TRANSPORT=fake`). The scenario of DESIGN «Test richiesti — E2E»: configure the support
   mailbox + enable tickets (seed via a setup helper or the settings UI), open `/tickets`, wait for the
   PoW, submit, read the confirmation link from the outbox JSON, confirm, find the ticket in
   `/assistenza`, reply (wait for the undo window; with the Posta send worker running the outbox gets the
   reply with `[T-n]`), customer reply from the portal, resolve, vote. Plus `X-Robots-Tag` header on
   `/login` and `/tickets`, `robots.txt` content, axe (light and dark) on `/tickets`, the portal and the
   desk, 360 px without horizontal scroll. Run only your spec plus a quick re-run of `public.spec.ts`
   and `a11y.spec.ts`.
5. **Docs**: `CHANGELOG.md` entry at the top of «Non ancora pubblicato» in the house style (tables,
   migration, env vars, routes, traps); a news entry in `src/domain/news.ts` (next `n`, plain Italian,
   for CRM users: «Assistenza: i clienti aprono richieste da crm…/tickets…»); `docs/deploy.md` section
   «Assistenza (ticket)» (create the supporto@ mailbox in Posta, enable in Impostazioni › Assistenza,
   nginx must pass `X-Real-IP`, `TICKET_WORKER`, the noindex choice).
6. Report `docs/assistenza/reports/E.md`: what you fixed, test/build results with numbers, open issues.
