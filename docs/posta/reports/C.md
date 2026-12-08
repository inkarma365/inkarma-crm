# Report C — AI assistant

## Checks

`npx vitest run`: 99 files passed, 1 skipped (1818 tests, 3 skipped). `tsc --noEmit`: 0 errors. `eslint` on my files: clean. (After the last change, an optional default on `retriage`, only the `ai-*` tests, `tsc` and `eslint` were re-run.) Nothing was run against the real OpenRouter, and no build or browser run.

## Files (all new, except A's stub `openrouter.ts`)

- `src/server/ai/`: `openrouter.ts`, `fake-llm.ts`, `models.ts`, `usage.ts`, `kb.ts`, `skills.ts`, `skill-import.ts`, `deps.ts`, `context.ts`, `json-stream.ts`, `draft-generate.ts`, `auto-draft.ts`, `triage.ts`, `triage-worker.ts`, `test-run.ts`, `prompts/{shared,triage,draft}.ts`
- `src/app/api/posta/bozze/genera/route.ts`
- `tests/unit/ai-{openrouter,prompts,triage,drafts,route,skills,models}.test.ts`, `ai-kit.ts` (uses D's `mail-drafts-kit.ts`)

## Exports for the UI

Admin functions check the role themselves, except `listModels`, `usageReport` and `previewSkillImport` (**the caller must**).

| Module | Functions |
|---|---|
| `openrouter` | `isAiConfigured(env?)`, `getLlm(env?)`, `createOpenRouterClient(opts)`, `LlmError`, type `LlmPort` |
| `models` | `listModels({needTools?})` → `{id,name,contextLength,promptUsdPerM,completionUsdPerM,isAlias,recommended}[]`; `assertModelAvailable(id,{needTools?})` (call before saving a model) |
| `usage` | `usageReport(db,{from: Date,to: Date})` → `{total,byAccount,byKind,byModel,lastRuns}`; `budgetState(db,settings,now)`; `monthSpendUsd(db,now)` |
| `kb` | `listKbDocs`, `getKbDoc`, `createKbDoc`, `updateKbDoc`, `deleteKbDoc`, `reorderKbDocs(db,admin,ids)`, `setAccountKbDocs(db,admin,accountId,docIds)`, `kbForAccount(db,accountId)` → `{docs,hash,chars,tokens}` |
| `skills` | `listSkills`, `getSkill`, `createSkill`, `updateSkill`, `setSkillEnabled`, `deleteSkill`, `setAccountSkills(db,admin,accountId,[{skillId,mode}])`, `setSkillAccounts(db,admin,skillId,[{accountId,mode}])`, `skillsForAccount` |
| `skill-import` | `previewSkillImport(bytes)` → `{name,title,description,body,files,warnings}`; `saveSkillImport(db,admin,preview)` |
| `triage` | `retriage(db,user,messageId)`; `ruleSuggestions(db,user)` → `{fromAddress,accountId,category,count}[]`; `triageMessage(db,messageId,deps,{manual?})` |
| `test-run` | `testModel(db,admin,{messageId,triageModel?,draftModel?,instructions?})` → `{triage, draft}`, each `{ok:true,result,model,costUsd,durationMs}` or `{ok:false,model,error}` |
| `draft-generate` | `generateDraft(db,user,input,deps,onEvent,{signal?})` → `DraftDone \| null` (never throws) |
| `triage-worker` | `startTriageWorker(getDb,getDeps,env?)` (already called by B's `sync-worker.ts`), `runTriageTick` |

## Streaming route

`POST /api/posta/bozze/genera`, JSON body = A's `draftGenerateSchema`. Before the stream: 401, 403 (foreign origin), 400, 404 (not the user's), all `{error}`. Then `text/event-stream`: `: ok`, `: ping` every 15 s, and `event: <type>` + `data: <whole event as JSON>`:

- `{type:"step", step, draftId?}` (the first one carries `draftId`; over budget a step says «Budget mensile superato»)
- `{type:"delta", text}`: pieces of the body
- `{type:"done", draftId, version, subject, body, notes, model, costUsd}`
- `{type:"error", message}`

The client must use `fetch` and read the body (not `EventSource`), and replace the streamed text with `done.body`. Closing the request aborts the model call and restores the draft.

The model answers with a JSON schema; `body` is decoded from the stream as it arrives. Every tool round is streamed. After 4 tool rounds `tool_choice: "none"`.

## Fake LLM (`OPENROUTER_TRANSPORT=fake`)

- **Triage**: first matching keyword group in the email wins: credentials/account suspended → `phishing`; «hai vinto», lotteria, casinò… → `spam`; newsletter/unsubscribe → `newsletter`; «urgente», «non funziona», site down → `supporto` 3, reply; «preventivo», «quanto costa» → `commerciale` 2, reply; fattura/F24/pagamento/IBAN → `amministrazione` 2; noreply/rinnovo/scadenza → `notifica` 1; sconto/offerta → `promozione` 0. Otherwise `cliente`/`altro` 1 (reply if there is a «?»), or `newsletter` 0 for bulk mail. Confidence 0.95, summary `Riassunto di prova: <subject>`.
- **Draft**: `Gentile <sender name>,` (or `Buongiorno,`), `grazie per il Suo messaggio.`, then `Ho seguito queste indicazioni: «…»` (revision: `Ho riscritto la bozza seguendo queste indicazioni: «…»`; none: `Questa è una proposta di risposta senza indicazioni.`), `Skill usate: …` if any, `Restiamo a disposizione.` Subject `Messaggio di prova` for a new message. Notes: «Bozza scritta dall'assistente di prova», «Verificare prezzi, date e impegni prima di inviare».
- An on-demand skill is loaded when its name appears in the instructions. 60 ms between streamed pieces. A small fixed model list.
- Not checked against B's mail fixtures (not there yet).

## Cost and budget

- One `ai_run` row per triage call, per draft (tool rounds summed), per revision and per test (`prova`); cost is OpenRouter's `usage.cost`. An aborted or cut stream records no cost, so spend can be slightly under the real one.
- The month is the Rome calendar month; exceeded when spend ≥ budget.
- Over budget: triage → `saltato`, no automatic drafts. Manual drafts, tests and «Riprova» still run.
- Every request forces `data_collection: "deny"`. Logs carry model, status and duration only.

## Decisions DESIGN did not cover

- Triage: certain without a model only for spam score ≥ 15 and automatic senders with under 20 characters of text. Order of precedence: a person's correction, rules, model.
- Pushes only for unread mail received in the last 24 h, never for spam/phishing or on «Riprova». Mail that could not be triaged (no key, over budget, three failures) notifies as B's sync does: level `tutte` or a rule.
- 3 attempts, pauses of 1 and 5 minutes; a claim expires after 5 minutes.
- Drafting: the row goes to `generazione` without a version bump; success sets `da_approvare` with `version + 1`; failure restores the previous status and deletes a row it had just created. Both writes apply only while the row is still `generazione` (D's request). Rows stuck there for 10 minutes are released by the triage tick.
- At most one automatic draft per thread, ever; none while the thread has an open draft.
- `skillIds` in a request means exactly those, in full; operators can choose only among the mailbox's skills.
- At most 2 generations at a time per user.

## Requested changes in files I don't own

- B (`sync.ts`): `X-Spam: Yes` and `Auto-Submitted` are not stored, so triage cannot use them (a column would need a migration).
- B (`sync.ts`): rules with a `category` condition are only evaluated after triage, where I apply category, priority and notify, but not their `moveTo` or `markRead`.

## Known weak

- Automatic drafts run inside the triage tick, so a slow draft model delays the queue.
- With no `OPENROUTER_API_KEY`, queued mail is marked `saltato` and is not triaged later when the key is added (only with «Riprova»).
- The default move to Junk (B's `moveTo`) is type-checked but not exercised by a test; tests inject their own.
- The triage worker stops with `MAIL_SYNC=off`, which also means no release of stuck `generazione` rows.

## Coordinator follow-up

- Rules with a `category` condition now apply their `moveTo` / `markRead` after triage
  (`applyLateRuleActions` in `triage.ts`, inbox mail only, injectable as `AiDeps.applyRuleActions`). A
  message filed away this way gets no push and no automatic draft.
- `requeueSkipped` (`triage-worker.ts`, every tick): mail the queue skipped because the assistant was
  unavailable (`saltato`, `triageAttempts > 0`, never triaged, inbox, last 3 days, mailbox with AI on)
  goes back to `da_fare` once a model is available and the budget allows it.
