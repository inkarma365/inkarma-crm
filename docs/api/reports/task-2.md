# Task 2: nucleo di sicurezza (moduli puri e DB)

Stato: DONE_WITH_CONCERNS (vedi «Dubbi»).

## Cosa è stato fatto

Moduli di `src/server/api/`, senza HTTP, ognuno con i suoi test. Nessuna nuova dipendenza (CIDR con `node:net` + `BigInt`).

## Interfacce per il Task 3 e successivi

- `scopes.ts`: `API_SCOPES` (`{scope, description, highRisk}[]`, 24 voci), `type ApiScope`, `isApiScope(s)`, `PRESETS.readOnly|operational` (`{label, scopes}`), `type ScopeRequirement = readonly ApiScope[] | { anyOf: readonly ApiScope[] }`, `hasScopes(granted, required)`, `missingScopes(granted, required): ApiScope[]` (per `anyOf` non soddisfatto restituisce l'intera lista), `needsSeparationWarning(scopes)`.
- `cidr.ts`: `ipInCidrs(ip, cidrs)`, `parseCidr`, `isValidCidr`, `normalizeCidr`. Un IP non valido non combacia mai; un CIDR non valido è ignorato. Un IPv4-mapped combacia con i CIDR IPv4, con `::/0` e `::ffff:0:0/96`; un `::ffff:a.b.c.d/N` con N ≥ 96 è normalizzato a IPv4.
- `errors.ts`: `class ApiError(status, code, message, {fields?, missingScopes?, retryAfterS?})`; fabbriche `notFound`, `invalidApiKey`, `insufficientScope(missing)`, `validation(zodError)` (422 `validation_failed`, `fields` per percorso puntato), `preconditionRequired` (428), `preconditionFailed` (412), `conflict`, `rateLimited(retryAfterS)`, `quotaExceeded(bucket?)`, `payloadTooLarge`, `unsupportedMediaType`, `apiDisabled` (503 `api_disabled`), più `badRequest(code, msg)`, `methodNotAllowed`, `unprocessable(msg)`, `internalError`, `idempotencyKeyRequired` (428 `idempotency_key_required`), `idempotencyInProgress` (409), `idempotencyKeyReused` (422), `idempotencyOutcomeUnknown` (409). `toApiError(err)`, `mapServiceError(err, map)` (mappa per messaggio esatto del `UserError`, valore `ApiError` o funzione; non mappato → `toApiError`), `toErrorResponse(err, requestId) → { status, body, headers }` (`Retry-After` se presente). `UserError` non mappato → 422 `unprocessable`; ignoto → 500 `internal_error` con log.
- `etag.ts`: `canonicalJson`, `etagOf(dto)`, `checkIfMatch(header, currentDto): "missing" | "match" | "mismatch"` (accetta `*` e liste, confronto forte).
- `rate-limit.ts`: `consumeRate(apiKeyId, cls, n = 1, nowMs?) → { ok, limit, remaining, resetS, retryAfterS }` (read 120, write 30, costly 10 al minuto, ricarica continua, il batch prende `n` gettoni o nessuno), `rateLimitHeaders(result)` (`RateLimit-Policy`, `RateLimit`, `Retry-After` se rifiutato), `authBlockedFor(ip, nowMs?)`, `recordAuthFailure(ip, nowMs?)` (20 in 60 s → blocco 15 min, LRU 10.000 IP; IP ignoto = una voce condivisa), `resetRateLimits()`, `authFailureEntries()`. Stato su `globalThis.__apiRateLimit`.
- `quota.ts`: `DEFAULT_QUOTAS`, `quotaDay(now)`, `consumeQuota(db, apiKeyId, bucket, n, limit, now): boolean`, `quotaUsage(db, apiKeyId, day)`. Giorno = `romeDateKey` di `src/domain/rome-time.ts`.
- `idempotency.ts`: `claim(db, {apiKeyId, key, method, route, requestHash, now}) → {kind: "new"} | {kind: "replay", status, body} | {kind: "in_progress"} | {kind: "mismatch"} | {kind: "unknown"}`, `complete(db, {apiKeyId, key, status, body})`, `PENDING_MAX_MS` (10 min), `IDEMPOTENCY_TTL_MS` (7 giorni).
- `audit.ts`: `writeAudit(db, row)`, `recordAggregate(kind, "key:<id>" | "ip:<addr>", nowMs?)`, `flushAggregates(db): number`, `resetAuditAggregates()`, `cleanupApi(db, now, deps?: { notify }) → { audit, agg, idempotency, actionsExpired, keyWarnings }` (asincrona).
- `keys.ts`: `generateApiKey()`, `parseApiKey(str)`, `getPepper(version, env?)`, `hashSecret(secret, version?)`, `verifySecret(secret, storedHash, version?)`, `createApiKey(db, input, byAdminId, now?) → { key: ApiKeyInfo, plaintext }`, `revokeApiKey(db, id, byAdminId, now?)`, `updateApiKey(db, id, patch, byAdminId)`, `type ApiKeyInfo` (riga senza `secretHash`), `type CreateApiKeyInput`, `type UpdateApiKeyInput`, `DEFAULT_EXPIRY_DAYS`, `MAX_EXPIRY_DAYS`, `resetPepperWarning()`.
- `auth.ts`: `isApiEnabled(db, env?)` (`API_DISABLED=1` vince, poi `settings.api.enabled`; il 503 lo dà il Task 3), `authenticate(db, req: Request, now?) → ApiPrincipal { apiKey (riga, mai da serializzare), user: {id, name}, scopes, quotas, ip }`. **Lancia** `ApiError` invece di restituirlo: 400 `api_key_in_query`, 429 `rate_limited` (IP bloccato), 401 `invalid_api_key` generico per tutto il resto.
- `worker.ts`: `startApiWorker(getDb, getDeps)` (aggancio in `src/instrumentation.ts`, `API_WORKER=off` lo spegne): flush degli aggregati ogni 60 s, `cleanupApi` ogni 24 h (primo giro dopo 60 s).

## Decisioni

- **Kill switch**: `isApiEnabled`, come da ruling.
- **Scope «uno qualsiasi»**: `{ anyOf }` in `hasScopes`/`missingScopes`.
- **Quote**: creando una chiave i limiti possono solo essere ≤ ai default (§6: «modificabili in riduzione»); `updateApiKey` li riduce rispetto a quelli correnti.
- **Autenticazione**: la chiave senza header `Authorization` risponde 401 ma non conta come fallimento per il blocco (nessuna credenziale provata); header malformato e credenziali sbagliate sì. I fallimenti sono aggregati per `ip:` e, se il `keyId` esiste, anche per `key:`. Il blocco dell'IP precede la verifica, quindi anche una chiave valida da un IP bloccato riceve 429.
- **Pepper**: in `getPepper` produzione senza variabile → errore (la verifica di deploy la richiede prima). Il controllo di deploy sta in `deployEnvReport` (`src/lib/deploy-env.ts`), non in `productionEnvErrors`, perché quest'ultimo gira anche per il server e2e e per i test; il fail-fast all'avvio resta quindi solo per le richieste API. `API_KEY_PEPPER` e `API_DISABLED` aggiunti a `DEPLOY_ENV_KEYS`, `.env.example`, `docs/deploy.md`, `tests/deploy/simulate-deploy.sh`.
- **Worker**: un worker dedicato (`worker.ts`) invece di nuovi passi in `monitor-worker.ts`: il test del monitor conta le chiamate a `getDb` e si sarebbe rotto; il worker nuovo ha test propri.
- **Idempotenza**: `complete` riempie anche una prenotazione già `unknown` (il gestore ha finito in ritardo): un nuovo tentativo riceve l'esito vero. Una riga più vecchia di 7 giorni viene scartata al `claim` stesso, oltre che dalla pulizia.
- `lastUsedAt`/`lastUsedIp`: aggiornati in `authenticate` con un UPDATE condizionato (al massimo una volta al minuto).

## Test e risultati

File: `tests/unit/api-{cidr,scopes,errors-etag,rate-limit,quota-idempotency,keys,audit,auth,worker}.test.ts`, `tests/unit/deploy-env.test.ts` (aggiornato). 99 test nuovi.

- `npx tsc --noEmit -p .` pulito; `npx eslint` sui file toccati pulito.
- Suite completa: 159 file passati, **2717 passed, 4 skipped** (base 2618).
- TDD: i moduli e i test sono stati scritti insieme, **senza** un RED per modulo. In sostituzione ho verificato che i test mordono con due mutazioni dopo il fatto: `expiresAt <= now` → `<` in `auth.ts` fa fallire il test della scadenza esatta; `requestHash !== …` → `false` in `claim` fa fallire il test di `mismatch`. Entrambe ripristinate. Un primo tentativo di agganciare il flush a `monitor-worker.ts` ha rotto `tests/unit/monitor-worker.test.ts` (conteggio di `getDb`): ripristinato, da qui `worker.ts`.

## File toccati

Nuovi: `src/server/api/{scopes,cidr,errors,etag,rate-limit,quota,idempotency,keys,audit,auth,worker}.ts`, i 9 file di test sopra.
Modificati: `src/lib/deploy-env.ts`, `src/instrumentation.ts`, `.env.example`, `docs/deploy.md`, `tests/deploy/simulate-deploy.sh`, `tests/unit/deploy-env.test.ts`, `CHANGELOG.md`.
Fine riga: i file esistenti CRLF sono stati modificati preservando CRLF.

## Autoverifica

- Nessun test senza asserzioni; i casi limite di CIDR, scadenza esatta, batch oltre la capacità, LRU, upsert degli aggregati sono coperti.
- `ai_tokens` è consumabile con `n` arbitrario (dichiarato dopo la generazione dal Task 11).

## Dubbi

- Le notifiche agli admin per creazione, revoca e modifica degli scope (spec §3) **non** sono nei servizi `keys.ts`, che non hanno `deps`: le deve fare l'azione admin del Task 4 con `deps.notify`.
- `authenticate` lancia invece di restituire l'errore: il Task 3 lo cattura con `toErrorResponse`.
- IP non determinabile (`TRUSTED_PROXY_HOPS=0` o header assente): tutti i fallimenti confluiscono in una voce `unknown`, quindi 20 fallimenti da chiunque bloccano per 15 minuti ogni client senza IP. Scelta prudente; con la configurazione di produzione (X-Real-IP di nginx) non si presenta.
- Il fail-fast di `API_KEY_PEPPER` all'avvio non c'è (solo `check-env` del deploy): se si vuole anche l'arresto all'avvio va aggiunto a `productionEnvErrors` aggiornando il server e2e di Playwright.
