# S1 — notifications, team emails, reminders, calendar feeds, server alerts in the recipient's language

**Model:** GPT-6.1 Terra, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules
are part of this brief.** Own worktree, branch `i18n/s1`. Also read `docs/i18n/reports/W1.md` for the new
`NotifyPayload.text` and `teamNotificationEmail(..., locale)`.

Goal: everything **addressed to an operator** by the system (push, team email, assigned tasks, appointment changes,
quote accepted/refused/opened, signature, file downloads, server down/up/certificate alerts, ICS feed, Google Calendar
event descriptions) is composed in the **recipient's** `user.locale`, never the actor's.

## Owns (plus new `src/i18n/messages/notify-*.ts`, `tests/unit/i18n-s1*.test.ts`)

```
src/server/notify.ts   src/server/push.ts   src/server/jobs.ts   src/server/events.ts   src/server/tasks.ts
src/server/quote.ts    src/server/quote-link.ts   src/server/signature.ts   src/server/job-edit.ts
src/server/health.ts   src/server/uptime.ts   src/server/monitor-worker.ts   src/server/event-cleanup.ts
src/server/files/shares-download.ts   src/server/email/**   src/server/google-calendar/**
src/domain/ics.ts   src/domain/google-event.ts   src/app/api/calendar/**   src/app/api/google-calendar/**
```

`src/server/mail/sync.ts` («Posta ferma») is S3's: S3 converts that one call with the same pattern.

## Tasks

1. Convert **every** `fireNotify`/`notify` call in your files from `{title, body}` to `text: (locale) => ({ title, body })`
   built with `tFor(notifyNs, locale)`. Parameters must be raw data (codes, names, status **keys**, dates as `Date`) and be
   formatted inside `text` with `makeFormat(locale)` and `labels` — e.g. `Preventivo ${decision}` becomes two keys
   (accepted / refused), not a translated fragment glued into a sentence.
2. `UserError`s in your files → `userError(ns, key, params)`.
3. `src/server/email/**`: only the **team** side is yours to translate (`teamNotificationEmail`, team footer, «Apri nel
   CRM», test-send of the team email). Customer email builders (`projectMessageEmail`, `receiptEmail`, quote, sign, share,
   renewal) stay Italian; mark them `// i18n: customer-facing`. `catalog.ts` (Impostazioni › Messaggi preview catalog):
   UI labels of the kinds are operator-facing → translate with an optional `locale` parameter (U5 calls it).
4. **ICS** (`/api/calendar/[token]`): the token identifies the user → load `user.locale`, pass to `src/domain/ics.ts`
   (`locale` parameter, default `it`): «Progetto», descriptions, calendar name. Event titles are data.
5. **Google Calendar**: each link belongs to a user → description lines («Progetto:», «Categorie:», «Con:», «Apri nel CRM:»)
   in that user's locale (`src/domain/google-event.ts` gets a `locale` parameter). Category labels: `labelHr ?? label` for hr.
   Changing language must not trigger a mass re-sync; new/updated events use the new language (state it in the report).
6. **Health/uptime alerts** to admins: titles/bodies per recipient; `formatMinutes` etc. via `makeFormat`/`t.plural`.
   Texts **stored** in `health_check.detail` stay Italian (PIANO §7 point 3) — mark `// i18n: data`.
7. Push payload title fallback in `src/app/sw.ts` stays «inKarma» (not yours).

## Tests

New `tests/unit/i18n-s1-notify.test.ts`: for at least assignment, new appointment, quote accepted, server down: one `it`
and one `hr` recipient receive their own language (fake push/mailer as in existing notify tests); ICS for an hr user
contains Croatian labels; Google event description for hr. Existing tests (`tests/unit/*notify*`, `ics`, `google-event`,
`google-calendar-*`, `health*`, `email-*`) pass unchanged.

## Extra acceptance

```bash
npx playwright test tests/e2e/calendar.spec.ts tests/e2e/health.spec.ts
```

Size: ≈200 strings, ≈25 files, but the most delicate signature changes. Report: `docs/i18n/reports/S1.md`.
