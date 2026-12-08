# S3 — Mail, AI and Tickets on the server: messages and bilingual AI output

**Model:** GPT-6.1 Terra, medium effort. **Wave 2** (after R1). **Read `docs/i18n/briefs/_W2-COMMON.md` first: its rules
are part of this brief.** Own worktree, branch `i18n/s3`. Read `docs/posta/DESIGN.md` («Smistamento», «Bozze AI»),
`docs/assistenza/DESIGN.md`, `docs/i18n/PIANO.md` §3.5, `docs/i18n/reports/W1.md`.

## Owns (plus new `src/i18n/messages/mailsrv-*.ts`, `tests/unit/i18n-s3*.test.ts`)

```
src/server/mail/**   src/server/ai/**   src/server/tickets/**   src/domain/mail/**   src/domain/tickets/**
src/app/api/posta/**
```

## Tasks

1. **Messages**: `UserError`s and zod messages → refs/`vmsg` (IMAP/SMTP connection test errors, uploads, rules,
   accounts, drafts, unsubscribe, KB/skill import, budget). API routes under `api/posta` translate with
   `userMessage(e, ctx, await getLocale())`. SSE payloads must carry data, not Italian sentences.
2. **«Posta ferma» notification** in `src/server/mail/sync.ts`: convert to `text: (locale) => …` (pattern in
   `docs/i18n/reports/W1.md`).
3. **Bilingual triage** (PIANO §3.5): helper `mailboxNeedsHr(db, accountId)` = some active user with access
   (`mail_account_access` or admin) has `locale = 'hr'`. When true, extend the JSON schema in `src/server/ai/prompts/triage.ts`
   with `summaryHr`, `keyPointsHr`, `reasonHr` (described **in Croatian**: «sažetak na hrvatskom, najviše 200 znakova»);
   parse, validate and store them in `triage.i18n.hr` (type in `src/domain/mail/types.ts`, optional). Do not change
   `mail_message.summary` (Italian, used by search). The prompt itself stays Italian except those field descriptions.
   Update `fake-llm.ts` so the fake transport returns the hr fields when asked (e2e uses it).
4. **Rule/heuristic reasons** (`triage.ts` builds `reason: "Punteggio antispam …"`, `src/domain/mail/heuristics.ts` signals):
   store an additional `reasonRef` (`{ ns: name, key, params }` — serialise the namespace by **name**, resolve via a small
   registry in your namespace file) and keep the Italian `reason` for the LLM and old readers. Signals sent to the LLM stay
   Italian.
5. **Draft notes**: the draft JSON `notes` (to the operator) gets `notesHr` when `mailboxNeedsHr`; the draft body (to the
   customer) is unchanged (language of the email).
6. **Tickets**: operator-facing server messages and AI summaries same pattern; anything to the customer (portal, emails,
   replies, canned answers) stays Italian (`// i18n: customer-facing`). If the tickets module is not finished at G1, convert
   only what exists and report.
7. Stored diagnostics (`ai_run.error`, account `lastError`, `ticket_mail_link.reason`): stay Italian (PIANO §7.3), mark
   `// i18n: data`.

## Tests

`tests/unit/i18n-s3-triage.test.ts`: with an hr user on the mailbox the request schema contains the hr fields and the parsed
result stores `i18n.hr`; without, it doesn't (byte-identical request to today — compare with the existing prompt tests);
`reasonRef` renders in hr. All existing `mail-*`, `ai-*`, `tickets-*` tests pass unchanged.

## Extra acceptance

```bash
npx playwright test tests/e2e/posta.spec.ts
```

Size: ≈450 strings, ≈70 files, plus the AI change. Report: `docs/i18n/reports/S3.md` (include token-cost impact estimate).
