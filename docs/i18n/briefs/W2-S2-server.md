# S2 — server and domain messages (everything outside Mail/AI/Tickets and outside S1)

**Model:** Claude Haiku 5.5, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its
rules are part of this brief.** Own worktree, branch `i18n/s2`. Read `docs/i18n/reports/W1.md` for `userError`, `vmsg`,
`userMessage(e, ctx, locale)`.

Goal: every error/validation message the server or a shared domain module sends to an operator becomes a catalog
message, translated at the boundary with the requester's locale. The Italian `message` stays identical (unit tests assert it).

## Owns (plus new `src/i18n/messages/server-*.ts`, `tests/unit/i18n-s2*.test.ts`)

```
src/server/*.ts  EXCEPT  notify.ts push.ts jobs.ts events.ts tasks.ts quote.ts quote-link.ts signature.ts job-edit.ts
                         health.ts uptime.ts monitor-worker.ts event-cleanup.ts errors.ts
                         renewal-reminders.ts receipt-email.ts (customer-facing: leave untouched)
src/server/files/**  EXCEPT  src/server/files/shares-download.ts
src/server/domain-lookup/**
src/domain/*.ts  EXCEPT  news.ts ics.ts google-event.ts calendar.ts default-templates.ts default-conditions.ts
src/lib/*.ts  EXCEPT  format.ts session.ts auth-core.ts zod-it.ts pwa.ts app-badge.ts splash-screens.ts stale-deploy.ts nav-guard.ts
src/app/api/search/**   src/app/api/push/**   src/app/api/health/**   src/app/api/healthz/**
```

## Tasks

1. `throw new UserError("…")` → `throw userError(ns, "key", params)`; exported message constants
   (`SELF_DEACTIVATE`, `EMAIL_TAKEN`, `PASSWORD_SHORT`, …) keep their exported name and Italian value (tests import them) —
   define them from the catalog (`renderRef(ref(ns,"key"), "it")`) and throw with the ref.
2. zod custom messages in `src/domain/**` (`users.ts`, `settings-validation.ts`, `customer-form.ts`, `intake.ts`, `phone.ts`,
   `address.ts`, …) → `vmsg(ns, "key", params)`. `IntakeFieldError` messages → with `ref` (W1 added it).
3. Labels returned by server functions and shown in the UI (e.g. search results «Progetto · Cliente», `job-list`/`todo`
   reasons, `services.ts` descriptions): return keys/refs or add an optional `locale` parameter (default `it`) — callers in UI
   files you don't own keep working; list the new parameter in your report so W3 can wire the callers.
4. `src/server/users.ts`, `profile.ts`: Better Auth error mapping messages via refs.
5. `src/server/categories.ts`: accept and persist `labelHr` in create/update (column added by W1), export a helper for U5.
6. Route handlers you own: `userMessage(e, ctx, await getLocale())`.
7. Do not translate: log lines, `console.*`, developer `Error`s, anything customer-facing (`public-job.ts` texts for the
   status page, receipt/renewal emails) — mark kept Italian with `// i18n: customer-facing` where the scanner flags it.

## Tests

`tests/unit/i18n-s2-errors.test.ts`: a sample of 10 refs renders in hr; `userMessage` of a domain zod schema failure in hr;
exported constants equal to their old Italian values. The whole existing unit suite passes unchanged.

## Extra acceptance

```bash
npx playwright test tests/e2e/settings.spec.ts tests/e2e/intake.spec.ts tests/e2e/guard.spec.ts
```

Size: ≈700 messages, ≈90 files, highly mechanical. Work file by file, commit every ~10 files. Report: `docs/i18n/reports/S2.md`.
