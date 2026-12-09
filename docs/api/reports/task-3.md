# Task 3: registro, pipeline HTTP, route catch-all, proxy, /me, /openapi.json

Stato: DONE.

## Cosa è stato fatto

- Registro (`src/server/api/registry/{types,index}.ts`), router, pipeline (`runOperation`, `handleHttp`), lettura del body, generatore OpenAPI, route `src/app/api/v1/[...path]/route.ts`.
- Operazioni `me.get` (`GET /me`) e `openapi.get` (`GET /openapi.json`) in `src/server/api/ops/meta.ts`. I file `ops/{catalog,search,customers,services,jobs,actions,tasks,events,domains,files,mail}.ts` esistono già vuoti (`export const ops: ApiOperation[] = []`): i task seguenti non toccano l'indice.
- Proxy: `/api/v1` e `/api/mcp` pubblici (niente cookie), `Content-Length` obbligatorio su POST/PUT/PATCH (411), chunked rifiutato su ogni mutazione (411), limite 1 MB (9 MB su `/api/v1/files/upload` e `/api/v1/jobs/*/attachments`), 413/411 in JSON `{error:{code,message},requestId}`. Un DELETE senza body non manda `Content-Length` (fetch/undici non lo manda), quindi passa.
- `idempotency.ts`: aggiunta `release(db, {apiKeyId, key})` (cancella una prenotazione ancora `pending`).
- Test: `tests/unit/api-security.test.ts` (generati dal registro), `tests/unit/api-pipeline.test.ts`, estensione di `tests/unit/public-paths.test.ts`; helper `tests/helpers/api.ts` e `tests/helpers/api-fake-ops.ts`.

## Come un task successivo aggiunge un'operazione

Nel file `src/server/api/ops/<area>.ts` (già esportato e già nel registro):

```ts
import { z } from "zod";
import { mapServiceError, notFound } from "../errors";
import { defineOperation, type ApiOperation } from "../registry/types";

const dto = z.object({ id: z.string(), name: z.string() }); // solo campi allowlist: tutto il resto viene tolto

const get = defineOperation({
  id: "customers.get",                       // tool MCP: customers_get
  method: "GET",
  path: "/customers/{id}",
  scopes: ["customers:read"],                // oppure { anyOf: [...] } oppure (input) => ["customers:write", ...]
  rateClass: "read",                         // read | write | costly
  input: { params: z.strictObject({ id: z.string() }) },   // params / query / body, sempre z.strictObject
  output: dto,
  mutation: false,                           // true per POST/PATCH/PUT/DELETE: serve Idempotency-Key
  ifMatch: false,                            // true: 428 senza If-Match e l'handler DEVE chiamare ctx.assertIfMatch(dtoCorrente)
  etag: true,                                // header ETag sulla risposta (GET di dettaglio e modifiche)
  audit: { resourceType: "customer", resourceId: (input, output) => input.params.id },
  summary: "Get a customer",                 // inglese: OpenAPI e MCP
  description: "…",
  async handler(ctx, input) {
    // ctx = { db, principal (principal.user.id è il byUserId), requestId, now, deps, revalidate(path),
    //         ifMatch, assertIfMatch(dto), consumeQuota(bucket, n) }
    try {
      const row = getCustomer(ctx.db, input.params.id /*, ctx.principal.user.id */);
      return { body: toCustomerDto(row) };   // { status?, body, headers? }
    } catch (e) {
      throw mapServiceError(e, { [CUSTOMER_NOT_FOUND]: notFound() });
    }
  },
});

export const ops: ApiOperation[] = [get];
```

Campi opzionali: `successStatus` (solo documentazione, es. 201/202), `quota: { bucket, units }` (consumata prima dell'handler; per importi noti dopo usare `ctx.consumeQuota(bucket, n)` nell'handler), `cost: (input) => n` (batch: 1 unità presa dopo l'autenticazione, le altre `n-1` dopo la validazione, tutto o niente), `bodyKind`/`maxBodyBytes`, `responseKind: "stream"`, `sample` (input valido usato dai test generati; **obbligatorio** se `scopes` è una funzione o se il body ha campi obbligatori).

Upload: `bodyKind: "raw"` (il body arriva in `input.raw = { kind: "raw", bytes, contentType }`) o `"multipart"` (`input.raw = { kind: "multipart", form: FormData }`); `input.body` resta `undefined`; `input.params`/`input.query` si validano come sempre. Default `maxBodyBytes`: 1 MiB json, 9 MiB raw/multipart (da allineare al proxy, che già conosce le due rotte di upload).

Download: `responseKind: "stream"`, `output: z.unknown()`, l'handler restituisce `{ stream: ReadableStream, contentType, contentLength?, filename?, status?, headers? }` (diventa `Content-Disposition: attachment` con `filename*`). Per la quota di download chiamare `ctx.consumeQuota("download_bytes", size)` prima di restituire lo stream. Uno stream non viene salvato nell'idempotenza (la prenotazione resta `pending`, poi `unknown`): usarlo solo su GET.

Errori: lanciare `ApiError` (fabbriche in `errors.ts`) o un `UserError` dei servizi; `mapServiceError(e, { MESSAGGIO: apiError })` per mappare per messaggio esatto; un `UserError` non mappato diventa 422 `unprocessable`, qualunque altro errore 500 generico (log, mai il messaggio al client). Le risorse non accessibili sono `notFound()`.

I test di sicurezza generati leggono `registry`: ogni nuova operazione ottiene gratis i 401/403/428/503/query-key/cookie/header. Per le operazioni con body obbligatorio mettere `sample`.

## Come usare `tests/helpers/api.ts`

```ts
import { setupApi, API_NOW } from "../helpers/api";

const api = setupApi({ scopes: ["customers:read"] });   // DB in memoria + API attiva + account di servizio + chiave
const r = await api.call("/customers", { query: { limit: "5" } });          // { status, headers, body (JSON o null), res }
const w = await api.call("/customers", { method: "POST", body: { ... } });  // Idempotency-Key automatica sulle mutazioni
await api.call("/customers/c1", { method: "PATCH", body: {...}, ifMatch: etag, idempotencyKey: "una-chiave-12345" });
const other = api.addKey(["customers:write"], { allowedCidrs: [...], quotas: { drafts: 1 }, expiresInDays: 1 });
await api.call("/x", { key: other.plaintext });        // key: null = nessuna Authorization
```

- `setupApi({ scopes?, enabled?: false, key?: Partial<CreateApiKeyInput>, registry? })`: ritorna `{ db, account, deps, sent, notified, key: {id, keyId, plaintext}, addKey(scopes, over?), call, now }`. Una chiave ha sempre almeno uno scope (senza `scopes` ne mette uno segnaposto, `catalog:read`).
- `call(path, { method, query, body, rawBody: {content, contentType}, headers, key, idempotencyKey: "auto" | string | false, ifMatch, ip (default 9.9.9.9, null = nessuno), registry, now })`. `path` è sotto `/api/v1`.
- `API_NOW` (2026-12-08T10:00Z) è l'istante fisso di chiavi e richieste; `resetApiState()` azzera rate limit e aggregati (la chiama `setupApi`).
- `ctx.revalidate` è un no-op nei test (`process.env.VITEST`, più `revalidate` iniettato dall'helper).
- Servono dati di dominio: usare `api.db` con i servizi esistenti, come negli altri test (`createCustomer(api.db, …)`).
- `tests/helpers/api-fake-ops.ts` (`fakeOps`, `fakeState`) ha operazioni solo-test che coprono ogni ramo della pipeline; si passano con `registry: fakeOps`.
- Il kill switch si prova con `enabled: false` o `process.env.API_DISABLED = "1"`.

## Interfacce per i task successivi

- `registry/types.ts`: `ApiOperation<S, O>`, `defineOperation`, `InputSchemas`, `OperationInput<S>` (`{params, query, body, raw}`), `OperationContext`, `HandlerResult`, `JsonResult`, `StreamResult`, `RawPayload`, `BodyKind`, `ScopeSpec`, `HttpMethod`.
- `registry/index.ts`: `registry: readonly ApiOperation[]`.
- `router.ts`: `createRouter(ops)` → `{ match(method, segments) }` (`match` | `not_found` | `method_not_allowed` con `allow`).
- `pipeline.ts`: `runOperation(op, raw: RawInput, principal, opts: PipelineOpts): Promise<OperationOutcome>` (non lancia mai: `outcome.error` se fallita; `outcome.json`/`outcome.stream`/`outcome.status`/`outcome.headers`), `handleHttp(req, opts?)`, `toResponse(outcome)`, tipi `RawInput` (`{ params, query, readBody? }`), `PipelineOpts` (`db, deps, now?, requestId?, idempotencyKey?, ifMatch?, userAgent?, method?, revalidate?`), `HandleOpts`.
- **Per MCP (Task 11)**: autenticare con `authenticate` (+ `isApiEnabled`), poi `runOperation(op, { params: {}, query: {}, readBody: async () => ({ json: args }) }, principal, { db, deps, idempotencyKey, ifMatch })`. MCP deve passare input già separato in params/query/body: la forma `{params, query, body}` è quella del registro.
- `request-body.ts`: `httpBodyReader(req)`, `readLimited`, `JSON_BODY_MAX`, `UPLOAD_BODY_MAX`.
- `openapi.ts`: `buildOpenApi(ops)`. `revalidate.ts`: `revalidateSafe`.
- `idempotency.ts`: `release`. `public-paths.ts`: `apiBodyProblem`, `apiBodyMax`, `isApiPath`, `API_JSON_MAX`, `API_UPLOAD_MAX`.

## Decisioni e scostamenti (tutti dal testo del §5, motivati)

- **Ordine**: autenticazione → rate limit (anche per rotte sconosciute, classe `read`) → 404/405 → scope. Una rotta inesistente senza chiave risponde 401, non 404 (nessuna enumerazione).
- **Header `Idempotency-Key` e `If-Match` prima della validazione del body**: il controllo di presenza/formato (428, 400 `invalid_idempotency_key`) e la presenza di `If-Match` (428) avvengono dopo lo scope e prima di leggere il body; la **prenotazione** avviene dopo la validazione (ruling). Così i test di sicurezza generati ottengono 428 senza dover costruire un body valido, e un 422 non brucia la chiave.
- **Scope come funzione**: valutata dopo la validazione (serve l'input); gli altri due tipi prima. Un chiamante senza scope può quindi vedere un 422 su una operazione a scope dinamico.
- **Costo del batch**: 1 unità subito dopo l'autenticazione, le altre dopo la validazione; se il resto non c'è, 429 e la prima unità resta consumata (la richiesta è stata tentata).
- **Rilascio della prenotazione**: l'azione non eseguita (412, 428, 429 dentro o fuori dall'handler, e ogni errore prima dell'handler) libera la chiave, così un retry con l'ETag nuovo non riceve il 412 in replay. Un errore deterministico dell'handler (<500, es. 404/409/422) viene salvato e ripetuto (con il `requestId` nuovo, `Idempotent-Replayed: true`). Un errore inatteso (500) lascia `pending`: dopo 10 minuti diventa `unknown`.
- **Idempotenza**: l'impronta include metodo, template, parametri di percorso, query e body validato (la spec dice template + body: senza i parametri di percorso `PATCH /x/1` e `PATCH /x/2` con la stessa chiave si confonderebbero). Si salva solo il DTO (o `{error}`), mai header o token.
- **If-Match**: la pipeline garantisce la presenza dell'header; il confronto lo fa l'handler con `ctx.assertIfMatch(dtoCorrente)` nella stessa transazione della scrittura. Se un'operazione `ifMatch: true` non lo chiama, la risposta è 500 `internal_error` (con log): errore di programmazione, visibile nei test.
- **Output**: il body dell'handler passa da `op.output.safeParse`: i campi extra vengono tolti (allowlist), un body non conforme è 500 con log (solo percorsi, mai valori).
- **Audit**: una riga per richiesta autenticata dopo il rate limit (anche 403, 404, 405, 422…); il 429 del rate limit non scrive la riga ma l'aggregato `rate_limited`; il 403 scrive riga e aggregato `forbidden`. L'audit non blocca mai la risposta (errori loggati).
- **Query senza schema**: qualsiasi parametro è 422 (strict). I campi di `fields` per params e query hanno prefisso (`params.id`, `query.limit`), quelli del body no; un'unknown key strict compare sotto il percorso del contenitore (`query`, `_`).
- **OPTIONS**: 405 subito, senza autenticazione e senza CORS.
- **Proxy DELETE**: vedi sopra (`Content-Length` non obbligatorio senza body).
- `meta.ts` non è nell'elenco del brief: contiene `me` e `openapi` per non toccare l'indice dopo.

## Test e risultati

- `npx tsc --noEmit -p .` pulito; eslint su `src/server/api`, proxy, public-paths, route e test nuovi pulito.
- Suite completa: 161 file passati (1 skipped), **2918 passed, 4 skipped** (base 2717, +201).
- `api-security.test.ts`: 145 test generati su `me.get`, `openapi.get` e le operazioni fake (no key, revocata, scaduta, account disattivato, cookie, chiave in query x3, kill switch x2, scope mancante, 428, header di sicurezza, nessun CORS).
- `api-pipeline.test.ts`: 31 test (envelope, DTO allowlist, ETag, OPTIONS, 404/405, 500 generico, stream, 415/400/422/413, scope anyOf e funzione, 403 aggregati, 429 con `Retry-After`, batch, replay/mismatch/in-progress/unknown, errore replicato, quota che libera la chiave, If-Match, audit, 401 aggregati, CIDR, revalidate, `/me`, `/openapi.json`, router).
- TDD: scritti con il codice nella stessa sessione, senza RED per modulo. Mutazioni dopo il fatto che i test rilevano: (1) controllo scope disattivato → 13 test falliscono; (2) senza il rilascio su 412/428/429 → fallisce il test di precondizione. Ripristinate.
- Il cookie nei test è un valore finto: la pipeline non legge mai i cookie, quindi un cookie reale non cambia l'esito (non è stata creata una sessione better-auth).
- Non eseguita una `next build` completa.

## File toccati

Nuovi: `src/server/api/{router,pipeline,request-body,revalidate,openapi}.ts`, `src/server/api/registry/{types,index}.ts`, `src/server/api/ops/{meta,catalog,search,customers,services,jobs,actions,tasks,events,domains,files,mail}.ts`, `src/app/api/v1/[...path]/route.ts`, `tests/helpers/{api,api-fake-ops}.ts`, `tests/unit/{api-security,api-pipeline}.test.ts`.
Modificati: `src/server/api/idempotency.ts`, `src/proxy.ts`, `src/lib/public-paths.ts`, `tests/unit/public-paths.test.ts`, `CHANGELOG.md`. Fine riga: i file CRLF sono rimasti CRLF.

## Dubbi

- Il parametro `now` di `handleHttp` serve ai test; in produzione è `new Date()`.
- `getDeps()` è letto a ogni richiesta (come nelle altre route); se è costoso va messo in cache.
- Il proxy risponde 411 anche a un `POST` senza body e senza `Content-Length`: i client HTTP standard mandano `Content-Length: 0`; un client che non lo fa deve aggiungerlo (va scritto nella documentazione per chi costruisce l'agente, Task 12).

## Fix round 1: cookie di sessione reale

Review: il test «cookie di sessione valido, nessuna chiave → 401» mandava una stringa finta.

- `tests/helpers/api.ts`: nuova `createHumanSession(db, email?, password?)`. Crea una persona con la vera istanza Better Auth (`createAuth(db)`), fa `signInEmail` con `returnHeaders`, ricava l'header `Cookie` dai `Set-Cookie` (nome e valore firmato reali) e lo risolve con `auth.api.getSession`, restituendo `{ cookie, userId, email }`.
- `tests/unit/api-security.test.ts`: il test generato crea una sessione reale per ogni operazione, verifica che il cookie contenga `session_token=` e che Better Auth lo risolva a un utente (`userId` non null), poi chiama senza `Authorization` e asserisce 401 `invalid_api_key`. Non può degradare a un cookie finto.
- Comando: `npx vitest run tests/unit/api-security.test.ts tests/unit/api-pipeline.test.ts` → 2 file, 190 test passati. `tsc` ed eslint puliti.
