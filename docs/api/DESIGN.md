# API esterna per agenti AI — specifica v1

Stato: approvata l'8/12/2026. Questa specifica è l'autorità per il piano [PLAN.md](PLAN.md).

Fonti:
- prima bozza;
- revisione di Kimi K3.1 Pro ([reports/kimi-review.md](reports/kimi-review.md));
- scelte del titolare:
  - posta: solo bozze, approvate da una persona;
  - preventivi, ricevute e condivisioni nella v1, ma tutti passano dall'approvazione umana;
  - server MCP insieme alla REST;
  - account di servizio dedicati.

## 1. Obiettivo e perimetro

Un agente AI gestisce il CRM via HTTP (REST JSON) e via MCP, autenticandosi con API key create dall'area admin. Le aree coperte sono:
- clienti, servizi e rinnovi;
- progetti;
- attività;
- calendario;
- domini;
- file;
- posta (lettura, smistamento e bozze).

Tutto ciò che arriva a terzi (email, preventivi, ricevute, notifiche di stato, link pubblici) richiede l'approvazione di una persona dalla UI.

**Fuori dalla v1:**
- utenti e password;
- credenziali delle caselle;
- impostazioni globali e AI in scrittura;
- firme e risposte ai preventivi;
- ICS e OAuth Google, push;
- **qualunque eliminazione**, salvo lo scarto delle bozze create dallo stesso account di servizio;
- invio diretto della posta;
- gestione delle chiavi via API;
- PDF della ricevuta;
- applicazione massiva delle regole.

## 2. Identità: account di servizio

- Ogni chiave appartiene a un **account di servizio**: una riga di `user` con `isService = true` (nuova colonna, default `false`) e `role = "user"`. Non può mai diventare admin.
- L'account di servizio **non può fare login**:
  - non ha una riga `account` con password;
  - un hook di better-auth rifiuta la creazione di sessioni per `isService = true`;
  - è escluso dagli elenchi di login e reset password, dalle notifiche push ed email agli utenti e dagli assegnatari proposti di default.
- Si crea dalla pagina admin `/impostazioni/api`, con nome ed email sintetica `agente-<slug>@service.invalid`. Gli accessi alle caselle di posta si assegnano con l'ACL esistente `mail_account_access`.
- **Permesso effettivo = scope della chiave ∩ quello che l'account di servizio può fare nei servizi.** `byUserId` viene sempre dall'account della chiave, mai dalla richiesta.
- **Un account di servizio non approva mai nulla.**
  - `assertPerson` (`src/server/mail/drafts.ts:393`) rifiuta `isService`.
  - Le nuove azioni di approvazione richiedono un utente umano.
- Se l'account di servizio viene disattivato (banned), tutte le sue chiavi smettono di funzionare e le sue richieste di approvazione in attesa vengono annullate.

## 3. Chiavi

- Formato: `inkcrm_<keyId>_<secret>`.
  - `keyId`: 12 caratteri dell'alfabeto base32 minuscolo `a-z2-7`.
  - `secret`: 32 byte casuali in base64url senza padding (43 caratteri).
  - Regex di parsing stretta: `^inkcrm_([a-z2-7]{12})_([A-Za-z0-9_-]{43})$`.
- Conservazione:
  - `secretHash = HMAC-SHA256(pepper_v, secret)` in esadecimale, più `pepperVersion` (intero, oggi 1).
  - `pepper_1` è l'env `API_KEY_PEPPER` (almeno 32 byte, in base64 o esadecimale).
  - In produzione, con l'API attiva, l'env è obbligatoria: `src/lib/deploy-env.ts` la verifica. In sviluppo e test c'è un fallback deterministico con un avviso.
  - Confronto con `timingSafeEqual` dopo il lookup per `keyId`. Se il `keyId` non esiste, si calcola comunque un HMAC fittizio.
- La chiave si mostra **una sola volta**. Non si recupera e non si modifica: per ruotarla se ne crea una nuova.
- Scadenza obbligatoria: predefinita 90 giorni, massimo 365. Avviso agli admin 7 giorni prima, con la notifica esistente.
- Modificabili dopo la creazione:
  - nome e nota;
  - scope, **solo in riduzione**: per allargarli serve una nuova chiave;
  - CIDR;
  - limiti giornalieri, **solo in riduzione**.
- Revoca immediata, con chi e quando. Alla revoca, le sue richieste di approvazione `pending` diventano `cancelled`.
- Allowlist CIDR facoltativa per chiave, su IPv4 e IPv6, valutata sull'IP di `clientIp()`. Se l'IP non è determinabile e c'è un'allowlist, la richiesta è rifiutata.
- Kill switch:
  - impostazione "API esterna attiva", spenta di default;
  - env `API_DISABLED=1`, che vince sempre;
  - spento → 503 su `/api/v1/*` e su `/api/mcp`.
- Gestione delle chiavi e degli account di servizio:
  - solo admin;
  - sessione con meno di 15 minuti (`session.createdAt`), altrimenti si chiede di rifare il login;
  - **vietata durante l'impersonificazione** (`session.impersonatedBy` valorizzato).
- Creazione, revoca, modifica degli scope e scadenza imminente notificano tutti gli admin. Le notifiche di anomalia (molti 401/403/429) sono raggruppate: al massimo una per chiave all'ora.

## 4. Scope

| Scope | Concede |
|---|---|
| `catalog:read` | categorie, servizi di catalogo, utenti assegnabili (id e nome; niente email; esclusi gli account di servizio) |
| `customers:read` | clienti: elenco e dettaglio (dati anagrafici e campi di contatto) |
| `customers:write` | crea e modifica i clienti, **esclusi** i campi di contatto e privacy |
| `customers:contact` | modifica email, telefono, PEC, indirizzo e consensi privacy (alto: cambia i destinatari) |
| `customers:documents` | elenco e download dei documenti del cliente |
| `services:read` / `services:write` | servizi del cliente, rinnovo, annullo, riattivazione; scadenze |
| `jobs:read` / `jobs:write` | progetti: elenco, dettaglio, crea, modifica, note, cambio stato **non terminale**, assegnatari, foto |
| `jobs:close` | stati terminali (consegnato, annullato…): chiude il progetto ed elimina gli eventi collegati |
| `jobs:notify` | **propone** l'invio di preventivo, ricevuta o notifica di stato (richiesta di approvazione) |
| `tasks:read` / `tasks:write` | attività (crea, modifica, completa, riapri) |
| `calendar:read` / `calendar:write` | eventi (crea, modifica) |
| `domains:read` / `domains:write` | domini, aggiornamento WHOIS, verifica uptime |
| `files:read` / `files:write` | drive: elenco, download, upload, cartelle, rinomina, sposta (niente sovrascrittura) |
| `files:share` | **propone** una condivisione pubblica (richiesta di approvazione) |
| `mail:read` | caselle accessibili, messaggi, corpi, allegati, contesto cliente |
| `mail:triage` | letto/non letto, stella, archivia, sposta, spam, posticipa, correzione dello smistamento |
| `mail:draft` | crea, modifica e scarta le **proprie** bozze; legge le proprie bozze |
| `mail:ai` | generazione AI di una bozza (costosa, con tetto giornaliero di token) |

Regole trasversali:
- **Niente scope di ricerca.** `GET /search` restituisce solo i tipi coperti dagli scope `*:read` della chiave.
- **Sotto-oggetti filtrati per scope.**
  - Dettaglio cliente: progetti solo con `jobs:read`, servizi con `services:read`, domini con `domains:read`.
  - Messaggio: contesto cliente solo con `customers:read`.
  - Bozza: originale solo con `mail:read`.
- Preset immutabili nella UI (non sono scope):
  - **Sola lettura**, il default: tutti i `*:read` tranne `mail:read` e `customers:documents`.
  - **Operativo**: Sola lettura più `customers:write`, `services:write`, `jobs:write`, `tasks:write`, `calendar:write`, `domains:write`.
  - **Personalizzato**.
- Gli scope ad alto rischio (`customers:contact`, `jobs:close`, `jobs:notify`, `files:share`, `mail:read`, `mail:ai`) si selezionano solo a mano e la UI li evidenzia.
- Regola di separazione: una chiave con `mail:read` e uno tra `jobs:notify`, `files:share` o `customers:contact` mostra un avviso esplicito (rischio di prompt injection) e richiede una spunta di conferma.

## 5. Pipeline di una richiesta

Tutte le operazioni stanno in un **registro** (`src/server/api/registry`). Ogni operazione dichiara:
- `id`, per esempio `customers.list`;
- `method` e `path` template;
- `scopes` richiesti;
- `rateClass`: `read`, `write`, `costly` o `triage`;
- `input`: Zod strict per params, query e body;
- `output`: Zod;
- `handler(ctx, input)`.

Una sola route catch-all `src/app/api/v1/[...path]/route.ts` instrada sul registro. Il server MCP usa lo stesso registro. L'OpenAPI e i test di sicurezza si generano dal registro.

Ordine nel wrapper:
1. Kill switch → 503.
2. Solo `Authorization: Bearer inkcrm_…`.
   - Chiave in query string (`api_key`, `key`, `token`) → 400.
   - I cookie sono **ignorati**.
   - Header assente o malformato → 401.
3. Autenticazione: parsing, lookup, HMAC, poi i controlli su revoca, scadenza, account di servizio attivo e CIDR. Ogni fallimento dà un 401 generico (`invalid_api_key`).
   - Limite sui fallimenti: 20 al minuto per IP, poi 429 per 15 minuti.
   - Mappa LRU limitata a 10.000 IP, su `globalThis`.
4. **Rate limit per chiave, prima degli scope.** Token bucket su `globalThis`, per minuto:
   - `read` 120;
   - `write` 30;
   - `costly` 10;
   - `triage` 300: bucket separato per chiave, solo per i batch di triage della posta (costo = id unici, massimo 100 per richiesta; non tocca `read` né `write`).
   - Header `RateLimit-Policy`, `RateLimit` e `Retry-After`.
5. Scope → 403 `insufficient_scope`, con l'elenco degli scope mancanti.
6. Parsing e validazione:
   - JSON con `Content-Type: application/json`, altrimenti 415;
   - body al massimo 1 MB, altrimenti 413;
   - Zod strict → 422 con `fields`.
7. **Idempotenza**, obbligatoria su POST, PATCH, PUT e DELETE.
   - Header `Idempotency-Key`: da 8 a 128 caratteri `[A-Za-z0-9_-]`. Mancante → 428.
   - Si prenota con un INSERT atomico in `api_idempotency` (unique su `apiKeyId` + `key`), salvando `requestHash = sha256(method, route template, body canonico)`.
   - Se la chiave esiste già:
     - stesso hash e `done` → si ripete la risposta salvata (status e JSON) con l'header `Idempotent-Replayed: true`;
     - `pending` → 409 `idempotency_in_progress`;
     - hash diverso → 422 `idempotency_key_reused`.
   - Una prenotazione `pending` più vecchia di 10 minuti si chiude come `unknown` e risponde 409 `idempotency_outcome_unknown`.
   - TTL 7 giorni.
8. Quote giornaliere persistenti per le operazioni contingentate. `UPDATE api_quota … WHERE count + n <= limit` atomico, altrimenti 429 `quota_exceeded`.
9. Lock ottimistico sulle modifiche (PATCH e transizioni di stato):
   - `If-Match` obbligatorio, altrimenti 428;
   - l'ETag è forte e vale `"<sha256 base64url del DTO corrente>"`;
   - se non corrisponde, 412 `precondition_failed`;
   - i GET di dettaglio restituiscono l'header `ETag`;
   - il confronto e la scrittura avvengono nella stessa transazione sincrona.
10. Handler: chiama i servizi di `src/server/*` con `byUserId = account di servizio`, poi esegue `revalidatePath` sulle pagine interessate.
11. Risposta:
    - solo DTO allowlist;
    - header `Cache-Control: no-store`, `X-Request-Id` (UUID generato; quello in ingresso si ignora), `X-Content-Type-Options: nosniff`;
    - nessun header CORS. `OPTIONS` → 405.
12. Audit, in una riga per richiesta autenticata. I 401 e i 429 sono aggregati per IP o chiave e per minuto in `api_audit_agg`. `lastUsedAt` e `lastUsedIp` si aggiornano al massimo una volta al minuto.

Formato degli errori: `{ "error": { "code": "...", "message": "...", "fields"?: {...}, "missingScopes"?: [...] }, "requestId": "..." }`.
- I codici sono una tassonomia tipizzata (`ApiError`), mai ricavata dai messaggi in italiano.
- Le risorse inesistenti e quelle non accessibili rispondono entrambe **404** `not_found`. Per esempio, `TASK_FORBIDDEN` (`src/server/tasks.ts:68-75`) diventa 404.
- Gli errori di trasporto di proxy e nginx (413) possono essere in testo semplice: la documentazione lo dice.

**Proxy** (`src/proxy.ts`, `src/lib/public-paths.ts`):
- `/api/v1/` e `/api/mcp` saltano il controllo del cookie: l'autenticazione la fa il wrapper.
- Le mutazioni richiedono `Content-Length`.
- Limiti sul body:
  - 1 MB per il JSON;
  - 9 MB sulle rotte di upload (`/api/v1/files/upload`, `/api/v1/jobs/*/attachments`), allineati a nginx (10 MB) e al servizio degli allegati (8 MB per le foto).

## 6. Quote giornaliere predefinite (per chiave, modificabili in riduzione)

| Bucket | Default |
|---|---|
| `approvals` (richieste di approvazione create: `jobs:notify` e `files:share`) | 30 |
| `drafts` (bozze create) | 100 |
| `ai_tokens` (token in ingresso e uscita delle generazioni, dichiarati da `ai_run`) | 200.000 |
| `upload_bytes` | 500 MB |
| `download_bytes` (file, documenti, allegati email) | 2 GB |
| `costly` (WHOIS e verifica uptime) | 100 |

Una bozza creata via API ha al massimo 10 destinatari in totale e nessun BCC.

## 7. Coda di approvazione (`api_action`)

Le operazioni verso terzi chiedono un'approvazione umana:
- `jobs:notify`: preventivo, ricevuta, notifica di stato;
- `files:share`: condivisione pubblica.

Come funziona:
- Ogni richiesta crea una riga `api_action`:
  - `kind`: `quote.send`, `receipt.send`, `status.notify`, `share.create`;
  - `payload` validato;
  - `targetType` e `targetId`;
  - destinatari risolti al momento della proposta;
  - `status`: `pending`.
- La risposta è `202` con `{ action: { id, kind, status } }`.
- Notifiche push e badge agli umani interessati: gli assegnatari del progetto e gli admin; per le condivisioni, gli admin.
- **Pagina `/approvazioni`** (voce di menu con badge; carta in "Oggi"):
  - ogni richiesta mostra contenuto, destinatari, progetto o cliente e la chiave che l'ha proposta;
  - c'è un avviso **"contatto modificato via API negli ultimi 7 giorni"** quando l'email del cliente è stata cambiata da un account di servizio;
  - le azioni sono "Approva e invia" e "Rifiuta".
- Approvare:
  - riverifica lo stato: progetto non chiuso, versione del preventivo invariata, file ancora esistenti;
  - poi chiama il servizio esistente **con l'utente umano come attore**, quindi con i suoi permessi;
  - salva l'esito (`done` o `failed`, con l'errore) senza token né URL pubblici nel risultato.
- Rifiutare → `rejected`.
- Una richiesta `pending` per più di 7 giorni → `expired` (pulizia nel worker esistente).
- Condivisioni proposte:
  - scadenza obbligatoria, al massimo 30 giorni;
  - destinatari al massimo 5, solo indirizzi già noti nel CRM (email dei clienti o mittenti presenti nelle caselle);
  - marcate "proposta dall'agente";
  - l'URL pubblico non viene **mai** restituito all'API.
- L'API legge lo stato con `GET /api/v1/actions/{id}` e `GET /api/v1/actions?status=`.

La posta non usa `api_action`. L'agente crea bozze (`origin` = quello dell'API, `createdById` = account di servizio), che compaiono in "Da approvare" della Posta. L'approvazione resta quella esistente: solo `approveDraft`, solo da una persona.

## 8. Dati sensibili e DTO

- Serializer espliciti in `src/server/api/dto/*`, con schema Zod di output. Mai righe Drizzle.
- Restano sempre esclusi:
  - `publicToken`, `signToken`, token e hash delle condivisioni, `passwordHash`, `tokenEnc`;
  - URL WhatsApp e URL pubblici;
  - credenziali e sessioni, `icalToken`;
  - email degli utenti;
  - IP delle risposte ai preventivi;
  - `dataUrl` delle firme;
  - `aiRunId` e `kbHash`.
- Un test di denylist scansiona ricorsivamente l'output di ogni operazione del registro con fixture complete e cerca chiavi o valori che corrispondono a `token|secret|hash|password|signToken|publicToken|wa\.me|/s/|/firma/|/t/`.
- I contenuti di terzi (corpo e oggetto delle email, nomi dei file) stanno in un oggetto `untrusted: {...}` e sono **solo testo semplice**, senza HTML. La documentazione per chi costruisce l'agente spiega come trattarli.
- Un `monitorUrl` con userinfo (`user:pass@`) viene rifiutato in ingresso (422).
- Date: ISO 8601 UTC per i timestamp. Le date senza ora (scadenze, deadline) sono `YYYY-MM-DD` nel fuso `Europe/Rome`.
- Importi in centesimi interi.
- Paginazione a cursore opaco (base64url): `limit` predefinito 50, massimo 100. Batch al massimo da 100 id. Il costo di un batch conta un'unità per id nel rate limit.

## 9. SSRF e rete

- L'API non accetta mai URL da scaricare.
- WHOIS e uptime riusano senza modifiche `checkSite` e `publicLookup` (anti-SSRF già presenti); `allowPrivate` mai.
- Gli URL che vengono dalle email (disiscrizione, link) sono restituiti solo come dati `untrusted`.

## 10. Audit e osservabilità

- `api_audit`: una riga per richiesta autenticata dopo il rate limit, con:
  - `id`, `apiKeyId`, `userId`, `requestId`;
  - `method`, `operationId`, `resourceType`, `resourceId` (ricavati dal server);
  - `status`, `errorCode`;
  - `ip`, `userAgent` (al massimo 200 caratteri), `durationMs`, `at`.
  - **Mai** corpi, query o header di autorizzazione.
- `api_audit_agg` (`bucketMinute`, `kind` = `auth_fail`|`rate_limited`|`forbidden`, `apiKeyId` o `ip`, `count`): aggregati in memoria e scritti ogni minuto.
- Conservazione: 90 giorni per `api_audit`, 30 per `api_audit_agg`, 7 per `api_idempotency`. Pulizia giornaliera nel worker esistente.
- Pagina admin "Registro":
  - filtri per chiave, stato, operazione e data;
  - esportazione CSV con le celle che iniziano per `= + - @` neutralizzate.
- Metriche per chiave nella pagina: chiamate e errori nelle ultime 24 ore, quote usate oggi.

## 11. Server MCP

- `POST /api/mcp`, Streamable HTTP **stateless** (risposte JSON, nessuna sessione), con l'SDK ufficiale `@modelcontextprotocol/server` 2.5.0 (l'SDK v2, successore di `@modelcontextprotocol/sdk`).
- Correzioni emerse in implementazione (il codice ha ragione, v. [reports/task-11.md](reports/task-11.md)):
  - un batch JSON-RPC ha al massimo **20** messaggi (`MCP_MAX_BATCH`), altrimenti 400 `-32600` senza eseguire nulla;
  - `initialize`, `ping` e `tools/list` costano **1 unità `read`** ciascuno (notifiche gratis); un rifiuto è HTTP 429 con JSON-RPC `-32000`;
  - gli stati di `api_action` comprendono anche `approved` (approvata, in esecuzione), tra `pending` e `done`/`failed`;
  - le operazioni **binarie** (corpo `raw` o `multipart`, risposta in streaming) **non sono tool**: restano solo REST;
  - un errore di `tools/call` è un risultato `isError` con `structuredContent` `{ error, requestId, status }`; un tool fuori scope risponde come uno inesistente (`Unknown tool`);
  - nel Registro il metodo è `MCP`.
- Stessa autenticazione e stessa pipeline del wrapper: kill switch, chiave, rate limit, scope, idempotenza, quote, audit.
- `tools/list` espone solo le operazioni del registro coperte dagli scope della chiave.
- Il nome di un tool è l'`id` dell'operazione con `_` al posto di `.`. Lo schema di input viene dallo Zod dell'operazione.
- Le mutazioni accettano `idempotencyKey` (obbligatorio) e `ifMatch` come argomenti.
- `tools/call` esegue lo stesso handler senza passare da HTTP. Il risultato contiene `structuredContent` (il DTO) più un testo JSON.
- I contenuti `untrusted` sono preceduti da un'avvertenza testuale fissa.

## 12. Endpoint v1

```
GET  /api/v1/me                                  (nessuno scope) chiave, account, scope, quote, scadenza
GET  /api/v1/openapi.json                        (nessuno scope) OpenAPI 3.1 generata dal registro
GET  /api/v1/search?q=                           filtrato per scope *:read
GET  /api/v1/catalog                             catalog:read

GET  /api/v1/customers?q=&cursor=&limit=         customers:read
POST /api/v1/customers                           customers:write (+ customers:contact se ha campi di contatto)
GET  /api/v1/customers/{id}                      customers:read (sotto-oggetti per scope) + ETag
PATCH /api/v1/customers/{id}       If-Match      customers:write / customers:contact secondo i campi
GET  /api/v1/customers/{id}/services             services:read
POST /api/v1/customers/{id}/services             services:write
PATCH /api/v1/services/{id}        If-Match      services:write
POST /api/v1/services/{id}/renew   If-Match      services:write (rinnovo di un periodo; l'ETag impedisce il doppio rinnovo)
POST /api/v1/services/{id}/cancel  If-Match      services:write
POST /api/v1/services/{id}/reactivate If-Match   services:write
GET  /api/v1/renewals?withinDays=60              services:read (+ domini solo con domains:read)
GET  /api/v1/customers/{id}/documents            customers:documents
GET  /api/v1/documents/{id}/download             customers:documents (quota download_bytes)

GET  /api/v1/jobs?status=&customerId=&assigneeId=&updatedSince=&cursor=   jobs:read
POST /api/v1/jobs                                jobs:write (nessuna notifica al cliente; il token pubblico non si espone)
GET  /api/v1/jobs/{id}                           jobs:read + ETag (note, storico stati, attività, allegati come metadati)
PATCH /api/v1/jobs/{id}            If-Match      jobs:write
POST /api/v1/jobs/{id}/notes                     jobs:write
POST /api/v1/jobs/{id}/status      If-Match      jobs:write; stati terminali anche jobs:close; mai notifiche
PUT  /api/v1/jobs/{id}/assignees/{userId}        jobs:write
DELETE /api/v1/jobs/{id}/assignees/{userId}      jobs:write (rimuove un'assegnazione; non è un'eliminazione di dati)
POST /api/v1/jobs/{id}/attachments               jobs:write (multipart, foto ≤ 8 MB, quota upload_bytes)
POST /api/v1/jobs/{id}/notify-requests           jobs:notify → 202 api_action {kind: quote|receipt|status}

GET  /api/v1/actions?status=&cursor=             jobs:notify o files:share (solo le proprie)
GET  /api/v1/actions/{id}                        idem

GET  /api/v1/tasks?mine=true|jobId=              tasks:read
POST /api/v1/tasks                               tasks:write
PATCH /api/v1/tasks/{id}           If-Match      tasks:write
POST /api/v1/tasks/{id}/complete                 tasks:write
POST /api/v1/tasks/{id}/reopen                   tasks:write

GET  /api/v1/events?from=&to=                    calendar:read (intervallo massimo 92 giorni)
POST /api/v1/events                              calendar:write
PATCH /api/v1/events/{id}          If-Match      calendar:write

GET  /api/v1/domains?q=&expiringWithinDays=      domains:read
POST /api/v1/domains                             domains:write
GET  /api/v1/domains/{id}                        domains:read + ETag
PATCH /api/v1/domains/{id}         If-Match      domains:write
POST /api/v1/domains/{id}/whois-refresh          domains:write, rateClass costly, quota costly
POST /api/v1/domains/{id}/check                  domains:write, rateClass costly, quota costly

GET  /api/v1/files?storage=&path=&cursor=        files:read
GET  /api/v1/files/download?storage=&path=       files:read (quota download_bytes)
POST /api/v1/files/upload?storage=&path=         files:write (raw body, ≤ 9 MB, rifiuta se esiste; quota upload_bytes)
POST /api/v1/files/folders                       files:write
POST /api/v1/files/rename                        files:write (rifiuta se la destinazione esiste)
POST /api/v1/files/move                          files:write (idem)
POST /api/v1/shares                              files:share → 202 api_action share.create

GET  /api/v1/mail/accounts                       mail:read (solo quelle accessibili all'account di servizio)
GET  /api/v1/mail/messages?accountId=&view=&q=&cursor=   mail:read
GET  /api/v1/mail/messages/{id}                  mail:read (testo semplice, al massimo 10 messaggi del thread paginati)
GET  /api/v1/mail/messages/{id}/attachments/{partId}   mail:read (≤ 25 MB, quota download_bytes)
POST /api/v1/mail/messages/batch                 mail:triage (≤ 100 id)
GET  /api/v1/mail/drafts?accountId=              mail:draft (solo le proprie)
POST /api/v1/mail/drafts                         mail:draft (≤ 10 destinatari, niente BCC; quota drafts)
GET  /api/v1/mail/drafts/{id}                    mail:draft (proprie) + ETag; originale solo con mail:read
PATCH /api/v1/mail/drafts/{id}     If-Match      mail:draft (solo nello stato bozza)
DELETE /api/v1/mail/drafts/{id}    If-Match      mail:draft (solo proprie e solo nello stato bozza)
POST /api/v1/mail/drafts/generate                mail:ai + mail:draft, rateClass costly, quota ai_tokens; sincrona, timeout 120 s

POST /api/mcp                                    server MCP (stesse chiavi)
```

## 13. Area admin `/impostazioni/api`

Voce in `settings-nav`, `requireAdmin` in pagina, action e route, più sessione recente e nessuna impersonificazione per le scritture.

- **Account di servizio**: crea, rinomina, disattiva, riattiva; accesso alle caselle.
- **Chiavi**: elenco con nome, `inkcrm_<keyId>_…`, account, scope o preset, creata da e quando, scadenza, ultimo uso e IP, stato, quote usate oggi.
- **Nuova chiave**: nome, account, preset o scope, scadenza, CIDR e quote. Il risultato si mostra una volta, con pulsante Copia.
- **Azioni sulla chiave**: modifica di nome e nota, riduzione degli scope e delle quote, CIDR, revoca.
- **Registro**: tabella filtrabile con esportazione CSV.
- **Impostazioni**: interruttore "API esterna attiva", con lo stato dell'env `API_DISABLED`.

## 14. Rischi di implementazione noti

- Le invarianti oggi stanno solo nelle server action: `manualStatusError`, la conferma per eliminare un dominio, il controllo di WHOIS in background. Vanno portate nei servizi, oppure il registro deve chiamare la stessa funzione delle action. Non vanno duplicate.
- `createJob` crea un token pubblico e invia notifiche interne: le notifiche interne vanno bene, il token non si espone mai.
- I `UserError` sono generici: ogni operazione mappa esplicitamente i propri errori in `ApiError`.
- `revalidatePath` funziona nei route handler. L'invalidazione è fatta da ogni operazione per le pagine che tocca.
- `pm2 reload` tiene vivi due processi per qualche secondo:
  - i limiti in memoria sono tolleranti;
  - idempotenza e quote stanno in SQLite.
