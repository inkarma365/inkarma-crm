# Task 10: operazioni posta

Stato: DONE_WITH_CONCERNS (concerns in fondo).

## Cosa è stato fatto

- `src/server/api/ops/mail.ts` (11 operazioni) e `src/server/api/dto/mail.ts` (allowlist + schemi Zod di output). L'account di servizio è un utente di posta normale (`{ id, role: "user" }`): l'ACL `mail_account_access` (`accessibleAccountIds`, `canAccessAccount`, `requireMessage`, `findDraft`) decide cosa vede. Casella, conversazione, messaggio, allegato, cartella o bozza non raggiungibili → 404, identico a «non esiste».
- **Solo bozze, mai invio.** Nessuna operazione chiama `approveDraft`, `retrySend`, `cancelSend`, `deleteForever` né scrive `sendAt` o stati `programmata`/`in_invio`/`inviata` (test sul sorgente del modulo, oltre ai test sul comportamento). `assertPerson` resta il cancello (rifiuta `isService` da DB, qualunque `role` dichiari il chiamante).
- `origin: "api"` aggiunto a `DRAFT_ORIGINS` (`src/domain/mail/types.ts`). **Nessuna migrazione**: `mail_draft.origin` è `text` senza CHECK (verificato in `drizzle/20261208112021_posta/migration.sql`) e l'enum Drizzle non entra nello snapshot. UI: `draftHeading` mostra «Proposta dall'agente» (`src/components/mail/compose/format.ts`). Le bozze dell'agente nascono `da_approvare` (coda «Da approvare» esistente).
- `writeDraft` (`src/server/ai/draft-generate.ts`) accetta `WriteOptions.origin` (`"ai"` default, `"api"`), usato per riga creata e per il salvataggio finale.
- `src/server/mail/drafts.ts`: `toViews` ora esportata (nessun altro cambio).
- `src/server/api/quota.ts`: `quotaRemaining(db, apiKeyId, bucket, limit, now)` e `chargeQuota(db, apiKeyId, bucket, n, now)` (addebito senza controllo del limite, per i token noti solo a lavoro finito).

| Operazione | Endpoint | Scope | Note |
|---|---|---|---|
| `mail.accounts.list` | `GET /mail/accounts` | `mail:read` | solo caselle concesse, con cartelle; niente host, utente, credenziali |
| `mail.messages.list` | `GET /mail/messages?accountId&folderId&view&q&cursor&limit` | `mail:read` | una riga per conversazione; mittente, oggetto, snippet, riassunto AI sotto `untrusted`; cursore opaco; casella/cartella non accessibile 404 |
| `mail.messages.get` | `GET /mail/messages/{id}?cursor&limit(≤10)` | `mail:read` | conversazione in testo semplice, dal più recente, ≤ 10 per pagina; `customer` solo con `customers:read`, `projects` con `jobs:read`, `domains` con `domains:read`; allegati non inline con nome e tipo sotto `untrusted` |
| `mail.attachments.download` | `GET /mail/messages/{id}/attachments/{partId}` | `mail:read` | stream; 413 `attachment_too_large` se la dimensione elencata > 25 MB; quota `download_bytes` = dimensione elencata, prima di aprire IMAP; il flusso è tagliato a dimensione+64 KB (la dimensione elencata è quella codificata, sempre ≥ decodificata); tipo rischioso (html/xml/svg/js) servito come `application/octet-stream` |
| `mail.messages.batch` | `POST /mail/messages/batch` | `mail:triage` | ≤ 100 id; `action`: mark_read, mark_unread, star, unstar, archive, move (`target` inbox/archive/junk o id di cartella, mai cestino/inviata/bozze), spam, not_spam, snooze (`until` futuro o null), set_triage; `cost` = n. id; risposta `{ ok, failed:[{id, reason: not_found|failed}] }` (nessun testo italiano dei servizi) |
| `mail.drafts.list` | `GET /mail/drafts` | `mail:draft` | solo `createdById` = account di servizio, cursore `{createdAt, id}`, default stati aperti, `status` opzionale |
| `mail.drafts.get` | `GET /mail/drafts/{id}` | `mail:draft` | ETag; `original` (id, mittente, oggetto, snippet) solo con `mail:read` |
| `mail.drafts.create` | `POST /mail/drafts` | `mail:draft` | 201; ≤ 10 destinatari in totale (to+cc), BCC → 422 (campo ignoto), niente a capo in oggetto/nomi; quota `drafts` presa dopo i controlli di accesso e prima della scrittura |
| `mail.drafts.update` | `PATCH /mail/drafts/{id}` | `mail:draft` | `If-Match`; solo `bozza`/`da_approvare` (409 dopo l'approvazione); non si può cambiare casella, stato, orario |
| `mail.drafts.delete` | `DELETE /mail/drafts/{id}` | `mail:draft` | `If-Match`; scarta (200 con la bozza `scartata`); solo `bozza`/`da_approvare` |
| `mail.drafts.generate` | `POST /mail/drafts/generate` | `mail:ai` + `mail:draft`, `costly` | non streaming, `writeDraft` con `AbortSignal.timeout(120_000)` → 504 `generation_timeout`; prima `ai_tokens` rimanenti > 0 (429) e `drafts` (solo se nuova); dopo `chargeQuota` con i token di `ai_run` dell'account (nel `finally`, anche se fallisce); nessuna scelta di modello né skill; 201 nuova, 200 riscrittura di una propria (`draftId` + `revise`) |

ETag di una bozza = `etagOf({ id, version, status })` (`draftEtagCore`): ogni transizione incrementa `version`.

## Interfacce per i task successivi

Nomi MCP: `mail_accounts_list`, `mail_messages_list`, `mail_messages_get`, `mail_attachments_download`, `mail_messages_batch`, `mail_drafts_list`, `mail_drafts_get`, `mail_drafts_create`, `mail_drafts_update`, `mail_drafts_delete`, `mail_drafts_generate`. Esportati da `ops/mail.ts`: `MAIL_BATCH_MAX`, `THREAD_PAGE_MAX`, `ATTACHMENT_MAX_BYTES`, `API_RECIPIENTS_MAX`, `GENERATE_TIMEOUT_MS`. DTO: `draftSchema`, `toDraftDto(view, withOriginal)`, `draftEtagCore`, `messageItemSchema`, `threadMessageSchema`, `mailAccountSchema`.

## Test

- `tests/unit/api-ops-mail.test.ts` (42): accounts (ACL, nessun dato di connessione), list (untrusted, cursore, ricerca, 404), get (10 per pagina, pagina 2, iniezione come dato, allegati, 404 uguale a «inesistente», customer/projects/domains per scope), allegato (stream, quota, 429, 404 x3, 413 senza consumo), batch (not_found per id, tutte le azioni, mai cestino/inviata/bozze/eliminazione, validazione, costo per id tutto-o-niente, 403 senza `mail:triage`), bozze (creazione, risposta con `original` solo con `mail:read`, BCC/>10/indirizzo/header injection/campi ignoti 422, risposta a tutti oltre 10 → 422 senza bozza residua, 404 senza quota, quota `drafts` prima della scrittura, elenco proprio e paginato, bozza altrui 404 su GET/PATCH/DELETE, casella revocata), edit/discard (If-Match 428/412, BCC e campi decisi da persone 422, 409 dopo approvazione umana, doppio scarto 412), **«l'agente non approva mai»** (`assertPerson`/`approveDraft`/`retrySend` rifiutano l'account di servizio anche con `role: "admin"` e la bozza resta invariata; nessuna operazione `send|approve|schedule|retry`; il sorgente non raggiunge quei servizi; create, patch e generate lasciano la bozza `da_approvare` senza approvatore né `sendAt`), generate (token dedotti da `ai_run`, `origin api`, riscrittura propria 200 e bozza altrui 404, richiede entrambi gli scope, 404 senza consumo, 429 a token esauriti con l'esecuzione che ha superato il limite comunque addebitata, 409 con AI spenta, 504 su timeout senza bozza residua, validazione), **push**: la casella concessa all'account di servizio notifica una persona e mai l'account di servizio.
- `tests/unit/mail-compose-ui-logic.test.ts`: etichetta «Proposta dall'agente».
- RED/GREEN: i test sono stati scritti insieme al codice (come i task 3 e 9). Mutazione dopo il fatto: con `notifyPush` dell'account di servizio forzato a true il test push fallisce (`expected [ Array(2) ] to not include 'https://push.example/service'`); ripristinato. Primo giro dei test: 5 falli (rateClass del batch, un `db.query` inesistente, il guard sul sorgente, `original` null con `mail:read`, il livello notifiche della casella) risolti nel codice o nel test.
- `npx tsc --noEmit -p .` pulito; eslint sui file toccati pulito.
- Suite completa: `npx vitest run` → 175 file passati (1 skipped), **3978 passed, 4 skipped** (i test nuovi di questo task sono 42, più un controllo in `mail-compose-ui-logic`).
- Nessun e2e (Playwright non eseguibile su questa macchina).

## File toccati

Nuovi: `src/server/api/dto/mail.ts`, `tests/unit/api-ops-mail.test.ts`, `docs/api/reports/task-10.md`.
Modificati: `src/server/api/ops/mail.ts`, `src/server/api/quota.ts`, `src/server/ai/draft-generate.ts`, `src/server/mail/drafts.ts`, `src/domain/mail/types.ts`, `src/components/mail/compose/format.ts`, `tests/unit/mail-compose-ui-logic.test.ts`, `CHANGELOG.md`. Fine riga rispettata (CRLF dove il file lo era).

## Concerns

1. **Rate limit del batch.** Il bucket `write` ha 30 unità al minuto: un batch da 31..100 id (costo per id) non passerebbe mai (`consumeRate` rifiuta `cost > limit`). `mail.messages.batch` dichiara quindi `rateClass: "read"` (120 al minuto), così il massimo da 100 è utilizzabile; il costo per id vale uguale. Se si preferisce un bucket dedicato serve una piccola estensione in `rate-limit.ts` (decisione del controllore).
2. **Limite di generazioni concorrenti.** `generateDraft` limita a 2 per utente con una mappa non esportata; l'API chiama `writeDraft` direttamente (per avere errori tipizzati e non parsare testi italiani), quindi quel tetto non si applica. Restano `rateClass: "costly"` (10/min) e la quota `ai_tokens`.
3. **Testo semplice.** Nessun helper HTML→testo serve: `mail_message.bodyText` (e il testo scaricato da `ensureBodyText`) è già testo semplice prodotto dalla sincronizzazione (`readBody`, max 32 KB); l'API non espone mai HTML. Un messaggio `text/plain` che contiene tag resta testo letterale (dato `untrusted`).
4. **Contesto cliente e spec.** Il brief generale dice «solo customerId senza customers:read», la spec (§4) dice «contesto cliente solo con customers:read». Ho seguito la spec: senza lo scope `customer` è assente del tutto (nemmeno l'id).
5. **Quota `drafts` e risposta a tutti.** I destinatari derivati da un messaggio originale sono noti solo dopo `createDraft`: se superano 10 la bozza è eliminata (riga mai visibile, nessun evento) e la richiesta è 422, ma l'unità `drafts` è già stata presa (caso raro; si evita indicando `to`/`cc`).
6. **Addebito dei token.** Si calcola dalle righe `ai_run` dell'account di servizio create durante la chiamata (rowid successivo a quello precedente). Due chiavi dello stesso account in parallelo potrebbero addebitarsi a vicenda i token: le generazioni concorrenti dello stesso account sono comunque limitate dal rate limit `costly` per chiave.
7. **Dimensione allegato.** La dimensione elencata è quella codificata (base64 ≈ +33%), quindi la quota `download_bytes` sovrastima leggermente; è il lato sicuro.
8. Un allegato con `meta.size` dichiarata falsa verso il basso potrebbe superarla di al massimo 64 KB (il flusso viene comunque interrotto con errore oltre `size + 64 KB`).

## Fix round 1

Supersedes the concerns above on the batch rate class, the missing concurrency cap and the reply-all quota loss.

Changes:
1. Generation cap shared: `acquireGenerationSlot(userId)` exported from `src/server/ai/draft-generate.ts`, used by `generateDraft` and by `mail.drafts.generate`. Cap full: 429 `rate_limited` with Retry-After (10 s), taken before any quota. The service account counts as one user.
2. New rate class `triage` (300/min per key, own bucket) in `rate-limit.ts`; `mail.messages.batch` uses it, cost = distinct ids. DESIGN.md §5 updated (class list and the limits list); CHANGELOG updated.
3. Reply-all overflow: `derivedReplyRecipients` (drafts.ts) counts the derived to/cc before `consumeQuota`; 422 with no `drafts` unit spent. The create-then-raw-delete path is gone.
4. `checkGenerateAccess(db, user, input, deps?)` also runs `assertAiAllowed` and the LLM-configured check: 409 before `consumeQuota`.
5. `chargeQuota` in the `finally` of generate is wrapped: failure is logged (`[api:mail.generate] ai_tokens charge failed`) and never masks the run outcome.

Tests (tests/unit/api-ops-mail.test.ts, 46 now): triage bucket (3 full batches pass, 4th 429 with `300;w=60`, read bucket still at 119); duplicate ids cost one unit; reply-all overflow leaves `drafts` usage 0; AI off per mailbox and LLM unconfigured both 409 with `drafts` 0; cap full gives 429 + Retry-After with no quota and no ai_run, slot returns after release; failing charge keeps 504. Added `vi.restoreAllMocks()` to afterEach (stacked AbortSignal spies leaked between tests).

Commands (PATH=/home/t3code/.local/node22/bin):
- `npx tsc --noEmit -p .`: clean.
- `npx eslint` on touched src and test files: clean.
- `npx vitest run tests/unit/api-ops-mail.test.ts`: 46 passed.
- `npx vitest run` (full): Test Files 175 passed | 1 skipped (176); Tests 3982 passed | 4 skipped (3986).
