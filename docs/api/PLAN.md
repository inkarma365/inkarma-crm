# Piano di implementazione — API esterna v1

**Spec:** [docs/api/DESIGN.md](DESIGN.md), che è l'autorità. Dove questo piano e la spec divergono, vale la spec.
**Branch:** `feat/api-esterna` (worktree `.claude/worktrees/api-esterna`).

## Global Constraints

- **Node 22**: prima di ogni comando `export PATH=/home/t3code/.local/node22/bin:$PATH`. Il `node` di sistema è il 18 e rompe vitest.
- Verifiche obbligatorie a fine task:
  - `npx tsc --noEmit -p .` pulito;
  - `npx vitest run <file dei test toccati>` verde;
  - `npx eslint <file toccati>` pulito.
- La suite completa (`npx vitest run`, circa 2 minuti, 2606 test alla base) va lanciata a fine task quando si toccano servizi esistenti.
- Stack: Next 16 (`src/proxy.ts`, non middleware), React 19, better-auth 1.7, SQLite + Drizzle 1.0 rc (`src/db/schema.ts`), Zod 4, Vitest, Playwright.
- Migrazioni:
  - una cartella in `drizzle/<timestamp>_<nome>/`, generata con `npx drizzle-kit generate --name <nome>`;
  - controllare l'SQL generato;
  - seguire lo schema delle migrazioni esistenti e di `src/db/migrate.ts`.
- Lingua:
  - codice, identificatori e commenti in inglese, come nel resto del repo;
  - testi della UI e messaggi di errore per l'utente in italiano, seguendo il tono delle pagine esistenti;
  - messaggi di errore dell'API (`message`) in inglese, codici `snake_case`.
- Si riusano i servizi di `src/server/*`. Non si duplica la logica: se un'invariante vive solo in una server action, la si sposta nel servizio e l'action la richiama.
- Mai restituire righe Drizzle, token, hash, URL pubblici o email degli utenti (spec §8).
- Ogni operazione del registro ha un test di sicurezza generato: 401 senza chiave, 403 senza scope, e 428 senza `Idempotency-Key` sulle mutazioni.
- Nessuna eliminazione di dati nella v1, salvo `DELETE /mail/drafts/{id}` (proprie bozze) e la rimozione di un assegnatario.
- Commit piccoli e frequenti, Conventional Commits, che terminano con `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Mai push.
- `CHANGELOG.md`: alla fine di ogni task, aggiornare la sezione "### API esterna per agenti AI" sotto "## Non ancora pubblicato" (crearla al primo task), nello stile delle sezioni esistenti.
- I resoconti dei sotto-agenti vanno anche in `docs/api/reports/task-N.md`, come in `docs/posta/reports/`.

## Task 1: Schema, migrazione e account di servizio

Obiettivo: tutte le tabelle della v1 e gli account di servizio che non possono fare login né approvare.

- `src/db/schema.ts`:
  - colonna `user.isService` (boolean, default false, not null);
  - tabelle:
    - `api_key` (spec §3): `id`, `name`, `note`, `keyId` unique, `secretHash`, `pepperVersion`, `userId` → user, `scopes` (JSON string[]), `allowedCidrs` (JSON|null), `quotas` (JSON con i bucket della spec §6), `createdById`, `createdAt`, `expiresAt`, `lastUsedAt`, `lastUsedIp`, `revokedAt`, `revokedById`, `expiryWarnedAt`;
    - `api_audit` e `api_audit_agg` (spec §10);
    - `api_idempotency`: `apiKeyId`, `key`, `method`, `route`, `requestHash`, `state` pending|done|unknown, `status`, `responseJson`, `createdAt`, unique(`apiKeyId`, `key`);
    - `api_quota`: `apiKeyId`, `day` (YYYY-MM-DD Europe/Rome), `bucket`, `count`, PK composta;
    - `api_action` (spec §7): `id`, `apiKeyId`, `userId`, `kind`, `status` pending|approved|done|failed|rejected|cancelled|expired, `targetType`, `targetId`, `payload` JSON, `recipients` JSON, `result` JSON, `error`, `createdAt`, `decidedById`, `decidedAt`, `contactChangedWarning` boolean;
  - indici su `api_audit(apiKeyId, at)`, `api_audit(at)`, `api_action(status, createdAt)`;
  - un campo per sapere se l'email di un cliente è stata cambiata da un account di servizio: preferire un evento esistente (timeline o note); altrimenti aggiungere una colonna `customer.contactChangedByServiceAt` (timestamp nullable).
- Migrazione `drizzle/<ts>_api_esterna/`.
- Impostazioni: aggiungere al blocco impostazioni esistente (`src/server/settings.ts`, `src/domain/settings-validation.ts`) `api: { enabled: boolean (default false) }`.
- Login degli account di servizio:
  - in better-auth (`src/lib/auth*.ts`), un hook `databaseHooks.session.create.before` che rifiuta gli utenti con `isService`;
  - test unitario che lo verifica.
- Esclusione degli account di servizio:
  - dagli elenchi di utenti assegnabili e selezionabili nella UI;
  - dalle notifiche push ed email agli utenti (`src/server/notify.ts`, `src/server/push.ts`);
  - dalla gestione utenti umani (password reset);
  - cercare tutti gli usi di `select ... from user`.
- `assertPerson` (`src/server/mail/drafts.ts:393`) rifiuta `isService`. Test.
- Servizio `src/server/api/service-accounts.ts`:
  - `createServiceAccount(db, {name}, byAdminId)`: id, nome, email sintetica `agente-<slug>-<rand4>@service.invalid`, `role` "user", nessuna riga `account`;
  - `renameServiceAccount`;
  - `setServiceAccountActive(db, id, active)` usa `banned`; la disattivazione annulla le sue `api_action` pending;
  - `listServiceAccounts`.
  - Test.
- Verifiche: tsc, i test nuovi, la suite completa.

## Task 2: Nucleo di sicurezza (moduli puri e DB)

Obiettivo: i moduli di `src/server/api/`, senza HTTP, con test unitari completi.

- `keys.ts`:
  - `generateApiKey()` → `{ keyId, secret, plaintext }` nel formato della spec §3;
  - `parseApiKey(str)` con la regex stretta;
  - `hashSecret(secret, version)`;
  - `getPepper(version)`: `API_KEY_PEPPER`; in sviluppo e test un fallback deterministico con `console.warn` una volta sola;
  - `verifySecret` con `timingSafeEqual`;
  - `createApiKey(db, input, byAdminId)`: valida gli scope (spec §4), la scadenza (default 90, max 365 giorni), i CIDR e le quote; restituisce il plaintext una sola volta;
  - `revokeApiKey`, che annulla le `api_action` pending;
  - `updateApiKey`: scope e quote solo in riduzione, altrimenti `UserError`.
- `src/lib/deploy-env.ts`: in produzione `API_KEY_PEPPER` è obbligatoria (≥ 32 byte decodificati) se `API_DISABLED` non è `1`. Aggiornare `.env.example`, `docs/deploy.md` e i test di deploy-env.
- `scopes.ts`:
  - costante `API_SCOPES` con descrizioni italiane per la UI e il flag `highRisk`;
  - `PRESETS` (spec §4);
  - `hasScopes(granted, required)`;
  - `missingScopes`;
  - `needsSeparationWarning(scopes)`.
- `cidr.ts`: `ipInCidrs(ip, cidrs)` per IPv4, IPv6 e IPv4-mapped, senza dipendenze nuove se possibile. Test sui casi limite.
- `errors.ts`:
  - `class ApiError { status, code, message, fields?, missingScopes? }`;
  - fabbriche: `notFound`, `invalidApiKey`, `insufficientScope`, `validation(zodError)`, `preconditionRequired`, `preconditionFailed`, `conflict`, `rateLimited(retryAfterS)`, `quotaExceeded`, `payloadTooLarge`, `unsupportedMediaType`, `apiDisabled`;
  - `toErrorResponse(err, requestId)`;
  - funzione `mapServiceError(err, map)` per le mappature esplicite per operazione;
  - i `UserError` non mappati → 422 `unprocessable` con il messaggio del servizio. Gli errori sconosciuti → 500 `internal_error`, senza dettagli, con log.
- `etag.ts`: `etagOf(dto)` = `"` + sha256 base64url del JSON canonico (chiavi ordinate) + `"`; `checkIfMatch(header, currentDto)`.
- `rate-limit.ts`:
  - token bucket per chiave e per classe (spec §5);
  - limitatore dei fallimenti di autenticazione per IP: LRU da 10.000 voci, 20 al minuto, blocco di 15 minuti;
  - stato su `globalThis` (sopravvive all'HMR), clock iniettabile per i test.
- `quota.ts`: `consumeQuota(db, apiKeyId, bucket, n, limit, now)` con un UPDATE/INSERT atomico in transazione; `quotaUsage(db, apiKeyId, day)`.
- `idempotency.ts`:
  - `claim(db, {apiKeyId, key, method, route, requestHash, now})` → `{kind: "new"} | {kind: "replay", status, body} | {kind: "in_progress"} | {kind: "mismatch"} | {kind: "unknown"}`;
  - `complete(db, …, status, body)`;
  - regola dei 10 minuti e TTL di 7 giorni (spec §5 punto 7).
- `audit.ts`:
  - `writeAudit(db, row)`;
  - aggregatore in memoria per `auth_fail`, `rate_limited` e `forbidden`, con flush ogni 60 secondi;
  - `cleanupApi(db, now)`: conservazione secondo la spec §10, poi le `api_action` pending più vecchie di 7 giorni → expired, e l'avviso di scadenza delle chiavi a 7 giorni (notifica agli admin con `src/server/notify.ts`, una sola volta grazie a `expiryWarnedAt`).
  - Agganciare `cleanupApi` e il flush al worker o all'instrumentation esistente (`src/instrumentation.ts`), come fanno gli altri worker.
- `auth.ts`: `authenticate(db, req, now)` → `ApiPrincipal { apiKey, user, scopes, quotas }` oppure `ApiError` 401, con tutti i controlli della spec §5 punto 3. Usa `clientIp` di `src/lib/client-ip.ts`.
- Test unitari per ogni modulo, compresi race e casi limite. Per l'idempotenza: due claim consecutivi con lo stesso hash, hash diverso, pending scaduto.

## Task 3: Registro, wrapper, route catch-all, proxy, /me, /openapi.json

Obiettivo: la pipeline HTTP completa con le prime operazioni e i test di sicurezza generati.

- `src/server/api/registry/types.ts`:
  - tipo `ApiOperation<I, O>`: `id`, `method`, `path` (template `/customers/{id}`), `scopes` (string[], oppure una funzione `(input) => string[]` per gli scope che dipendono dai campi), `rateClass`, `input` (Zod strict per `params`, `query` e `body`, oppure `bodyKind: "raw" | "multipart"`), `output` (Zod), `mutation` (boolean), `ifMatch` (boolean), `quota?`, `audit` (`resourceType` e una funzione che ricava `resourceId`), `handler(ctx, input)`, `summary` e `description` (inglese, per OpenAPI e MCP).
  - `ctx = { db, principal, requestId, now, deps, revalidate(path) }`.
  - Un handler può restituire `{ status?: number, body: O, headers?: Record<string,string> }` oppure uno stream binario (download) con metadati.
- `src/server/api/registry/index.ts`: raccoglie le operazioni dai file `src/server/api/ops/*.ts`. Creare subito i file vuoti `catalog.ts`, `search.ts`, `customers.ts`, `services.ts`, `jobs.ts`, `actions.ts`, `tasks.ts`, `events.ts`, `domains.ts`, `files.ts`, `mail.ts`, ciascuno con `export const ops: ApiOperation[] = []`, così i task seguenti non toccano l'indice.
- `src/server/api/router.ts`: match tra metodo e template (segmenti letterali prima dei parametri), 404 `not_found` per le rotte sconosciute e 405 con l'header `Allow`.
- `src/server/api/pipeline.ts`: `runOperation(op, rawInput, principal, opts)` esegue i passi 5-12 della spec §5. `handleHttp(req)` esegue i passi 1-12 e costruisce la `Response`. Il server MCP (Task 11) riusa `runOperation` e l'autenticazione.
- `src/app/api/v1/[...path]/route.ts`: esporta GET, POST, PATCH, PUT, DELETE e OPTIONS (405), tutti delegati a `handleHttp`. `export const dynamic = "force-dynamic"` e `runtime = "nodejs"`.
- Proxy (`src/proxy.ts`, `src/lib/public-paths.ts`):
  - `/api/v1/` e `/api/mcp` senza il controllo del cookie, ma con i limiti sul body della spec §5;
  - `Content-Length` obbligatorio sulle mutazioni, 411/413 in JSON quando possibile;
  - aggiornare `tests/unit/public-paths.test.ts`.
- Operazioni:
  - `GET /me`;
  - `GET /openapi.json`: OpenAPI 3.1 dal registro con `z.toJSONSchema`, security scheme bearer, le operazioni con i loro scope (`x-scopes`), i codici di errore e gli header `Idempotency-Key` e `If-Match`.
- Test di sicurezza **generati dal registro** in `tests/unit/api-security.test.ts`, per ogni operazione:
  - senza chiave → 401;
  - chiave revocata → 401;
  - chiave scaduta → 401;
  - account disattivato → 401;
  - un cookie di sessione valido e nessuna chiave → 401;
  - chiave in query → 400;
  - scope mancante → 403;
  - mutazione senza `Idempotency-Key` → 428;
  - kill switch → 503.

  Più test della pipeline: replay idempotente, mismatch, 429 con `Retry-After`, CIDR, header `no-store` e `X-Request-Id`, nessun header CORS, audit scritto, 401 aggregati.
- Helper di test riusabile `tests/helpers/api.ts`: crea DB, account di servizio e chiave con certi scope, e chiama `handleHttp` con una `Request`. I task seguenti lo usano.

## Task 4: Area admin `/impostazioni/api`

Obiettivo: la pagina admin della spec §13.

- Pagina `src/app/(app)/impostazioni/api/page.tsx` (con eventuali sottopagine `registro`) e `actions.ts`.
  - Le action usano `requireAdmin`.
  - Le scritture verificano la sessione recente (< 15 min, da `session.createdAt` tramite la sessione completa di better-auth, non `getSessionUser`) e l'assenza di `impersonatedBy`. In caso contrario, un messaggio che chiede di rifare il login.
- Voce in `src/components/settings/settings-nav.tsx`.
- Componenti in `src/components/settings/api/`, nello stile delle altre pagine di impostazioni (shadcn in `src/components/ui`):
  - account di servizio e accesso alle caselle (riusare l'editor ACL esistente della Posta se c'è);
  - elenco chiavi;
  - dialog "Nuova chiave" con preset, scope raggruppati, evidenza degli high risk, avviso di separazione con spunta, scadenza, CIDR e quote; il segreto si mostra una volta, con Copia e avviso;
  - modifica in riduzione e revoca con conferma;
  - registro con filtri ed export CSV (route `GET /impostazioni/api/registro/export`, solo admin, con neutralizzazione delle formule);
  - interruttore "API esterna attiva" e stato dell'env.
- Notifiche agli admin su creazione, revoca e riduzione degli scope (`src/server/notify.ts`).
- Voce "Novità" in `src/domain/news.ts`, seguendo le voci esistenti.
- Test:
  - unit delle action: admin obbligatorio, sessione recente, impersonificazione vietata;
  - e2e `tests/e2e/api-keys.spec.ts`: l'admin crea un account e una chiave, la chiave funziona su `/api/v1/me`, la revoca, la chiave dà 401.

## Task 5: Operazioni catalog, search, customers, services, renewals, documents

- File `src/server/api/ops/{catalog,search,customers,services}.ts` e i DTO in `src/server/api/dto/`.
- Endpoint della spec §12 per queste aree, con le regole di scope sui campi:
  - `customers:contact` per i campi di contatto e privacy;
  - sotto-oggetti filtrati per scope;
  - `search` filtrato per scope.
- Quando `customers:contact` cambia l'email di un cliente, registrare il cambio fatto da un account di servizio (campo del Task 1).
- Rinnovo e annullo con `If-Match` sull'ETag del servizio, così da evitare il doppio rinnovo.
- Documenti: download in streaming con la quota `download_bytes`; il servizio documenti esistente seleziona già campi sicuri (`src/server/documents.ts`).
- Spostare nei servizi la logica inline delle action di queste aree, se serve (vedi `docs/api/reports/` e l'inventario: la logica dei documenti cliente sta nelle action).
- Test di ogni operazione con l'helper `tests/helpers/api.ts`:
  - casi felici;
  - 404 su id inesistente;
  - 412 con ETag vecchio;
  - scope dei campi;
  - denylist del DTO (spec §8).

## Task 6: Operazioni jobs (senza notifica), tasks, events

- `src/server/api/ops/{jobs,tasks,events}.ts`, endpoint della spec §12.
- Progetti:
  - `POST /jobs` riusa il servizio di intake e creazione (`createJob`) e non espone mai il token;
  - `PATCH` usa `editJob` con il lock;
  - `status` usa il servizio di cambio stato **senza** notifica al cliente: gli stati terminali richiedono `jobs:close`, e `manualStatusError` va spostato nel servizio se oggi sta solo nell'action;
  - assegnatari;
  - note;
  - allegati foto multipart (≤ 8 MB, `saveAttachment` esistente, quota `upload_bytes`).
- Attività: un'attività non accessibile → 404 (non 403).
- Eventi: intervallo massimo 92 giorni; date con fuso `Europe/Rome`.
- Test come nel Task 5.

## Task 7: Operazioni domains

- `src/server/api/ops/domains.ts`.
- Rifiutare un `monitorUrl` con userinfo.
- `whois-refresh` e `check` riusano le funzioni esistenti con il loro anti-SSRF, `rateClass` costly e quota `costly`.
- Riportare nel servizio gli effetti in background che oggi avvia l'action alla creazione del dominio, senza duplicarli.
- Test, compreso che un indirizzo privato è rifiutato (riusando i casi di test esistenti dell'anti-SSRF).

## Task 8: Coda di approvazione, `/approvazioni`, notify-requests e shares

- `src/server/api/approvals.ts`:
  - `proposeAction(db, principal, kind, payload)`: valida, risolve i destinatari, imposta `contactChangedWarning`, consuma la quota `approvals`, notifica gli umani (spec §7);
  - `approveAction(db, actionId, humanUser, deps)`: riverifica, esegue il servizio esistente come utente umano e salva l'esito senza token né URL;
  - `rejectAction`;
  - `listActions`.
  - Un utente con `isService` non approva mai.
- Operazioni:
  - `POST /jobs/{id}/notify-requests`;
  - `POST /shares`: scadenza ≤ 30 giorni, ≤ 5 destinatari noti nel CRM, la condivisione nasce solo all'approvazione;
  - `GET /actions` e `GET /actions/{id}` (solo le azioni della propria chiave).
- UI:
  - pagina `src/app/(app)/approvazioni/` con elenco e dettaglio: contenuto, destinatari, avviso sul contatto modificato, Approva e invia, Rifiuta;
  - voce di menu con badge (`src/components/shell/nav-items.ts`, sul modello di `mail-badge`);
  - carta in "Oggi".
  - Chi approva: per i progetti, gli assegnatari o gli admin; per le condivisioni, gli admin.
- Test di servizio e di pagina, più un e2e minimo: proposta via API, approvazione dalla UI, invio verificato con `MAIL_TRANSPORT=outbox`.

## Task 9: Operazioni files

- `src/server/api/ops/files.ts` su `src/server/files/*` (driver locale e WebDAV).
- `list`: paginazione a cursore sull'elenco ordinato.
- `download`: streaming, quota `download_bytes`.
- `upload`:
  - raw body ≤ 9 MB;
  - rifiuto se il file esiste;
  - controllo del tipo reale con i magic bytes, se esiste già un helper;
  - quota `upload_bytes`.
- `folders`, `rename`, `move`: nessuna sovrascrittura.
- Validazione dei percorsi con le funzioni esistenti (normalizzazione e anti-traversal); test di traversal (`..`, percorsi assoluti, byte nulli).

## Task 10: Operazioni mail

- `src/server/api/ops/mail.ts` su `src/server/mail/*`. L'ACL delle caselle si applica all'account di servizio (`src/server/mail/access.ts`) e una casella non accessibile dà 404.
- DTO in testo semplice, con i contenuti di terzi sotto `untrusted`.
- Thread al massimo da 10 messaggi, paginati.
- Allegati ≤ 25 MB, in streaming, con la quota.
- `batch` di smistamento ≤ 100 id, con costo per id nel rate limit.
- Bozze:
  - solo le proprie (`createdById` = account di servizio);
  - ≤ 10 destinatari, niente BCC, quota `drafts`;
  - `origin` dedicato (aggiungere `"api"` a `DRAFT_ORIGINS` con la migrazione se serve, e mostrarlo nella UI "Da approvare" come "Proposta dall'agente");
  - `PATCH` e `DELETE` solo nello stato bozza, con `If-Match` sulla `version`.
- `generate`:
  - richiede `mail:ai` e `mail:draft`;
  - chiama il generatore esistente in modo **non streaming** (raccoglie l'esito), con timeout di 120 secondi;
  - controlla prima la quota `ai_tokens` dell'account e la scala dopo, con i token di `ai_run`.
- Test con `MAIL_IMAP_TRANSPORT=fake` e `OPENROUTER_TRANSPORT=fake`, come i test mail esistenti.

## Task 11: Server MCP `/api/mcp`

- Dipendenza `@modelcontextprotocol/sdk`: versione stabile recente, controllata con la skill find-docs o con ctx7.
- `src/app/api/mcp/route.ts` e `src/server/api/mcp.ts`, secondo la spec §11:
  - transport Streamable HTTP stateless con risposte JSON;
  - stessa autenticazione e kill switch;
  - `tools/list` filtrato per scope;
  - `tools/call` → `runOperation`;
  - `idempotencyKey` e `ifMatch` come argomenti;
  - avvertenza sui contenuti `untrusted`.
- Le operazioni binarie (download e upload) **non** si espongono come tool in v1.
- Test: initialize, `tools/list` filtrato, una chiamata di lettura, una mutazione senza `idempotencyKey` (errore), 401 senza chiave, kill switch.

## Task 12: Documentazione e verifica finale

- `docs/api/README.md`, per chi configura l'agente:
  - creazione di una chiave;
  - autenticazione;
  - scope;
  - idempotenza;
  - If-Match;
  - errori;
  - quote;
  - approvazioni;
  - MCP (esempio di configurazione client);
  - trattamento dei contenuti `untrusted`;
  - risposta a una chiave compromessa (revoca, verifica del registro, annullamento delle approvazioni).
- `docs/deploy.md`:
  - `API_KEY_PEPPER`;
  - nginx: nessuna cache su `/api/v1` e `/api/mcp`;
  - limiti del body.
- `CHANGELOG.md` completo.
- Suite completa vitest, `npx next build`, e2e dei Task 4 e 8.
