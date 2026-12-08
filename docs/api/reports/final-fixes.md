# Final fix report: whole-branch review of feat/api-esterna

Status: DONE_WITH_CONCERNS. All twelve items are implemented and committed. Nothing was pushed.

## Commits
- 82603d0 fix 1: reminders suspended for agent-edited services and domains
- 12851b8 fixes 2 and 3: interrupted approvals fail after 15 minutes, grouped anomaly notifications
- 859e2e4 fix 9: If-Match star refused with 412
- 4d7ab5a fixes 4 and 5: handler headers cannot override hardening headers, queryOf ignores prototype keys
- bff1fd6 fixes 6 and 7: registry guard tests and write-ordering rule, updateApiKey ceiling merges defaults
- 3934d4b fixes 8 and 10: contact-changed warning test, identical 422 for share proposals
- bde3fff fix 11: internal ZodError logged with the request id
- the docs commit (fix 12) and the commit adding this report at docs/api/reports/final-fixes.md

## What was done
1. Migration `20261208185745_agente_modifica_rinnovi` adds nullable `agentEditedAt` to `service` and `domain_name`. `createService`, `updateService`, `createDomain`, `updateDomain` take `{ byServiceAccount }` and set it; the API ops pass it. `runRenewalReminders` (currentStage, nextPlannedReminder, claimRetry for non-manual) skips flagged items through `reminderActive`. `confirmServiceAgentEdit` and `confirmDomainAgentEdit` call `assertPerson` and clear the flag. The UI component `agent-edit-notice.tsx` shows "Modificato dall'agente: promemoria sospesi finché non confermi" with a "Conferma" button, in Rinnovi, the customer services card and the domain page. The server action revalidates the pages.
2. `failInterruptedActions` turns `approved` rows older than 15 minutes into `failed` with a fixed Italian "esito incerto" message. It runs in the minute tick and in `cleanupApi`. It never retries.
3. `notifyAnomalies` sums 401, 403 and 429 per `key:<id>` over the last hour. Threshold is more than 20 (the spec gives no number, so this is a documented choice). At most one notification per key per hour, admins only, never service accounts.
4. Only ETag and Content-Disposition from the handler survive; the pipeline's own headers always win (JSON and stream).
5. `queryOf` is exported and skips `__proto__`, `constructor`, `prototype`.
6. `api-registry-guard.test.ts` covers the scopes [] allowlist, non-empty anyOf and params schema for every `{param}` path. The write-ordering rule is in `registry/types.ts`.
7. `updateApiKey` validates quotas against `{ ...DEFAULT_QUOTAS, ...k.quotas }`.
8. Regression tests for quote, receipt and status proposals on an agent-created customer.
9. `checkIfMatch` returns mismatch for `*`, so writes answer 412. About eleven tests that used `*` now use real ETags.
10. `shareUnavailable()` gives one identical 422 for an unknown address and a missing path.
11. A ZodError mapped to 422 is logged with `console.error` including the request id and operation id.
12. Docs in Italian: docs/api/README.md (sections 5, 7, 8, 11, 12 and new 13), docs/deploy.md, CHANGELOG.md.

## Tests: RED then GREEN
- renewal-agent-edit: 5 of 6 failed before the implementation. api-minute-tick: 7 of 7 failed. api-pipeline-hardening: 3 of 3 failed. api-keys ceiling test failed before the one-line fix. Fix 9: the full suite showed 11 failures from tests using `*` right after the change.
- Fix 10: no RED replay was possible; test and fix were applied together. This is disclosed, not proven.
- Registry guard tests and the fix 8 regression tests pass on existing behaviour (guards by nature).

## Other customer-facing senders audited
- Renewal reminders (`renewal-reminders.ts`): the one automatic sender with agent-writable text. Fixed.
- Mail drafts, share notifications, quote/receipt/status notifications: only sent after a person approves in /approvazioni (action runner); the contact-changed warning is shown and now tested for agent-created customers.
- Auth and system mail (password reset, invitations, admin alerts): no agent-writable content.
- Calendar and event reminders: go to staff, not customers.

## Verification (run in the worktree, PATH set to node22)
- `npx tsc --noEmit`: exit 0.
- `npx eslint` on all touched src and test files: 0 errors, 2 warnings (unused `_r` in api-approvals.test.ts:312, `_missing` in api-keys.test.ts:238; destructuring for omission).
- `npx vitest run`: 181 files passed, 1 skipped; 4032 tests passed, 4 skipped, 0 failed.
- `npx next build`: exit 0.
- Playwright e2e not run (libnspr4 missing).

## Concerns
- A person's own edit of a flagged item does not clear the flag; only "Conferma" does.
- Renew, cancel and reactivate via API do not set the flag (text unchanged).
- Existing services and domains have no flag after the migration, so their reminders continue.
- The anomaly threshold of 20 per hour is a choice, not from the spec.
- State for rate limits, auth failures and anomalies is in memory: pm2 must stay in fork mode with one instance (documented).
- E2E not exercised.

## Addendum: renew and reactivate set the flag (controller ruling)
- `reactivateService` and `markServiceRenewed` take `opts: { byServiceAccount }` and set `agentEditedAt` in the same transaction. The API `services.reactivate` and `services.renew` pass `{ byServiceAccount: true }`. `cancel` is unchanged (it stops reminders by itself) and a test pins that it sets no flag.
- Domains have no renew or reactivate operation in the API; the date moves only through `domains.update`, which already sets the flag. A test covers an agent moving the expiry date into the reminder window: no reminder until a person confirms.
- Tests written first. RED: the two new agent tests (reactivate, renew) failed with `agentEditedAt` null; controls (person reactivate and renew still remind; cancel sets no flag) and the domain test passed. GREEN after the change. New tests in `tests/unit/renewal-agent-edit.test.ts` (6 added) and `tests/unit/api-agent-edit-reminders.test.ts` (API renew and reactivate set the flag).
- Docs: README section 13 and CHANGELOG say that renew and reactivate set the flag, cancel does not, and that only "Conferma" clears it (a person's own edit does not): accepted by the controller.
- Results: covering files (renewal-agent-edit, api-agent-edit-reminders, api-ops-services, api-ops-domains): 73 passed. `npx tsc --noEmit` exit 0. eslint on touched files exit 0. Full `npx vitest run`: 181 files passed, 1 skipped; 4039 tests passed, 4 skipped, 0 failed.
- The earlier concern "renew, cancel and reactivate do not set the flag" is closed (cancel by design).

## Addendum 2: customer contact flag suspends reminders (re-review residual, Important)
- Problem: reminders go to `customer.email` read at send time, so an agent with `customers:contact` could change the email of a customer whose items were already confirmed and the next run would mail the planted address.
- Today's flag behaviour (checked first): `contactChangedByServiceAt` was set only by agent create/update and never cleared by anything; the approvals warning just looks at the last 7 days. A person editing the contact does not clear it (`updateCustomer` never touches it for people). I kept that and documented it.
- `RenewalItem.contactChanged` (from `customer.contactChangedByServiceAt`) is part of `reminderActive`, so `currentStage`, `nextPlannedReminder` and `claimRetry` (non-manual) all skip those items. Manual sends stay possible.
- `confirmCustomerContact(db, id, user: MailUser)` in `src/server/customers.ts`: `assertPerson`, then clears the flag. Action `confirmCustomerContactAction` revalidates /clienti/[id], /rinnovi and /approvazioni. Component `contact-changed-notice.tsx` on the customer page (shown when the flag is set): "Contatti modificati dall'agente: promemoria e invii sospesi finché non confermi" and "Conferma contatti".
- Approvals view: it already reads the flag as a 7-day window (`gt(changedAt, since)`), so a null flag simply shows no warning. Expected after a person confirms.
- Not changed (accepted): an agent changing the customer's name or company label.
- Tests: in `tests/unit/renewal-agent-edit.test.ts` (5 added): agent email change gives no reminder for a confirmed service and domain; confirm resumes them; a service account cannot confirm; a person's own edit neither sets nor clears the flag; a name-only change keeps reminding. RED seen: with `!item.contactChanged` removed, the suspension test failed (the other tests need the new function, so they could not run before it existed). `tests/unit/agent-notices.test.ts` (2) renders both notices with `renderToStaticMarkup` and checks the badge text and button. The repo has no component-test pattern (UI is covered by Playwright, which cannot run here), so this is a small new one in a `.ts` file because vitest only includes `tests/unit/**/*.test.ts`.
- Verification: `npx tsc --noEmit` exit 0; eslint on touched files exit 0; full `npx vitest run`: 182 files passed, 1 skipped; 4046 tests passed, 4 skipped, 0 failed; `npx next build` exit 0.
- Concerns: the flag never expires, so a customer created by an agent with an email stays suspended until a person presses "Conferma contatti"; e2e not run.
- Docs: README section 13 and CHANGELOG extended.
