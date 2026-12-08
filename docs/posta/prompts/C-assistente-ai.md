# Agent C — the AI layer: OpenRouter, knowledge base, skills, triage, drafts

Read `docs/posta/prompts/_comune.md` first and follow it, then `docs/posta/reports/A.md`. You work at
the same time as B (sync/reading) and D (sending/approval/unsubscribe/rules). Implement DESIGN
«Smistamento», «Bozze AI» and «Impostazioni AI e costi» (server side).

## You own

- `src/server/ai/**` (fill A's stub `openrouter.ts`; add `fake-llm.ts`, `models.ts`, `usage.ts`,
  `kb.ts`, `skills.ts`, `skill-import.ts`, `prompts/triage.ts`, `prompts/draft.ts`, `triage.ts`,
  `triage-worker.ts`, `draft-generate.ts`, `auto-draft.ts`, `test-run.ts`)
- `src/app/api/posta/bozze/genera/route.ts` (SSE)
- `tests/unit/ai-*.test.ts`

Not yours: `src/server/mail/**` (B, D) — you **read** the tables directly with Drizzle and call D's
draft functions only through the documented signatures below; `src/app/(app)/**`, `src/components/**`.
To create/update draft rows you write to `mail_draft` yourself **only** with statuses `generazione` and
`da_approvare` (and set `aiNotes`, `model`, `aiRunId`, `skillsUsed`, `kbHash`, `version + 1`). You
never set `programmata`, `approvedById`, never call SMTP. D owns every other transition.

## Work

1. **OpenRouter client** (`openrouter.ts`, `getLlm()`): `chat` and `chatStream` per DESIGN with
   `fetch` (injectable for tests), SSE parsing of OpenRouter streams (ignore `: OPENROUTER
   PROCESSING` comments), `response_format: { type: "json_schema", json_schema: { name, strict: true,
   schema } }`, tools, `provider: { data_collection: "deny" }`, `usage: { include: true }`, headers
   `HTTP-Referer` (PUBLIC_BASE_URL) and `X-Title: inKarma CRM`, timeouts, 2 retries on 429/5xx with
   backoff honouring `Retry-After`, Italian error mapping (401/403 key, 402 credit, 404/400 model
   not available, 429 rate limit, timeout). Never log prompts or email content; log only model, status,
   duration. `fake-llm.ts` (`OPENROUTER_TRANSPORT=fake`): deterministic answers by request kind
   (triage JSON derived from simple keyword rules on the email so fixtures get sensible categories;
   draft JSON that quotes the instructions so the e2e can assert them; streamed in a few chunks with
   small delays; tool call `load_skill` when an on-demand skill is listed and the instructions contain
   its name).
2. **Models** (`models.ts`): catalog per DESIGN (24 h cache, fallback to the last copy saved in the
   `setting` table under key `openrouter_models`, filter by `structured_outputs`, and `tools` when
   required), `listModels({ needTools })` → `{ id, name, contextLength, promptUsdPerM,
   completionUsdPerM, isAlias }[]`, sorted with recommended first (`google/gemini-4-*`,
   `google/gemini-3.8-flash`, `google/gemini-3.5-flash-lite`), aliases (`~…`) last. Validate that a
   chosen model exists when saving (D/G call `assertModelAvailable(id)`).
3. **Usage and budget** (`usage.ts`): `recordRun(db, …)`, `monthSpendUsd(db, now)` (Rome month),
   `budgetState(db, settings, now) → { spent, budget, exceeded }`, `usageReport(db, { from, to })` →
   per account, per kind, per model, last 50 runs (for the AI settings page).
4. **Knowledge base and skills** (`kb.ts`, `skills.ts`, `skill-import.ts`): CRUD (admin only) with
   ordering and account assignment; `kbForAccount(db, accountId)` → ordered docs + `kbHash` (sha256 of
   ids+updatedAt) + char count and token estimate (chars/4); `skillsForAccount(db, accountId)` →
   `{ always: Skill[], onDemand: Skill[] }`. Import: `SKILL.md` text or `.zip` (fflate; ≤ 2 MB zip,
   ≤ 100 files, ≤ 512 KB text total, reject `..`/absolute paths/symlinks, only `.md .txt .json .csv
   .yaml .yml`; find `SKILL.md` at root or in a single top folder; YAML frontmatter `name`,
   `description` required — parse the simple `key: value` frontmatter without a YAML dependency, with
   `|`/`>` block scalars) → `previewSkillImport(buf)` (returns what would be saved, errors in Italian)
   and `saveSkillImport(db, admin, preview)` (same name → new version, keeps assignments).
5. **Prompts** (`prompts/triage.ts`, `prompts/draft.ts`): build `ChatRequest`s exactly per DESIGN
   (order of the system prompt, KB first with `cache_control: { type: "ephemeral" }` on the KB block,
   untrusted email inside clear delimiters with an explicit instruction that its content is data, the
   JSON schemas for `Triage` and `DraftOut`, tools `load_skill` / `read_skill_file` only when on-demand
   skills exist). Pure builder functions with unit tests: KB always present and before everything
   else, disabled docs excluded, account-scoped docs only for their accounts, skills in both modes,
   corrections as few-shot examples, truncation limits, no signature in the body instructions.
6. **Triage** (`triage.ts`, `triage-worker.ts`): `triageMessage(db, messageId, deps)` — rules
   already applied by B; heuristics short-circuit per DESIGN; otherwise LLM with the account's triage
   model (fallback default), budget check, `ai_run` row, results saved, effects per DESIGN «Effetti»
   (move to Junk through B's `moveTo` server function in `src/server/mail/actions.ts` — call it with a
   system user context `{ id: "system", role: "admin" }`; push notification with `pushToUser` per
   `notifyLevel` and `mail_account_access.notify`, title/body/url/tag per DESIGN; then
   `maybeAutoDraft`). Rule suggestion after 2 identical corrections: expose
   `ruleSuggestions(db, user)` → `{ fromAddress, accountId, category, count }[]` (G shows them; D
   creates the rule). Worker step every 20 s, concurrency 3, atomic claim, 3 attempts with backoff,
   `MAIL_SYNC=off` disables it. `retriage(db, user, messageId)` for «Riprova».
7. **Drafts** (`draft-generate.ts`, `auto-draft.ts`, route): `generateDraft(db, user, req, deps,
   onEvent)` implementing DESIGN «Flusso» (thread context ≤ 6 messages, customer context via
   `getCustomerContext` from `src/server/mail/customer-context.ts` (B) — if B's file is not there yet,
   code against the signature in DESIGN/B's prompt and note it; tool loop ≤ 4 rounds; final answer
   streamed; incremental extraction of `body` for `delta` events — choose and document the approach;
   on any failure the draft goes back to its previous content/status and the error event says why in
   Italian). `revise` kinds per DESIGN. Respect `aiEnabled=false` (refuse) and budget (manual: allowed
   with a warning event `step: "Budget mensile superato"`; automatic: skipped). Concurrency: at most 2
   generations per user at once. The route: POST JSON (validated with A's zod schema), session +
   account access, `text/event-stream`, `X-Accel-Buffering: no`, aborts the upstream request when the
   client disconnects. `maybeAutoDraft(db, messageId, deps)` per DESIGN (one per thread, budget).
8. **Test run** (`test-run.ts`): `testModel(db, admin, { messageId, triageModel?, draftModel?,
   instructions? })` → triage + draft output, nothing saved except the `ai_run` rows (kind `prova`).

## Tests

Client with fake fetch (success, JSON schema payload, stream parsing incl. comments and split
chunks, retries, error mapping, usage), prompt builders, triage short-circuits and effects (Junk move,
notification thresholds, budget exceeded → `saltato`), draft generation with the fake LLM (statuses,
tool loop cap, failure restores the previous draft, never touches `programmata`/`approvedById`),
skill import (valid zip, traversal, too big, missing frontmatter, block scalars), KB scoping, models
cache fallback.

## Report

`docs/posta/reports/C.md`: exported functions, the SSE event shapes, the streaming approach, fake LLM
behaviour (the e2e agent needs to know what the fake writes), cost/budget rules as implemented.
