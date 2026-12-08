# Task 5: catalog, search, customers, services, renewals, documenti cliente

Stato: DONE_WITH_CONCERNS (vedi «Dubbi»).

## Cosa è stato fatto

Operazioni nel registro (file `src/server/api/ops/{catalog,search,customers,services}.ts`, indice non toccato), DTO con schema Zod di output in `src/server/api/dto/`.

| Operazione | Endpoint | Scope |
|---|---|---|
| `catalog.get` | `GET /catalog` | `catalog:read` |
| `search.get` | `GET /search?q=` | `{ anyOf: customers:read, jobs:read, domains:read, services:read }` |
| `customers.list` | `GET /customers?q=&cursor=&limit=` | `customers:read` |
| `customers.create` | `POST /customers` | funzione dei campi (sotto) |
| `customers.get` | `GET /customers/{id}` | `customers:read` + ETag |
| `customers.update` | `PATCH /customers/{id}` (If-Match) | funzione dei campi |
| `customers.documents.list` | `GET /customers/{id}/documents` | `customers:documents` |
| `documents.download` | `GET /documents/{id}/download` (stream) | `customers:documents`, quota `download_bytes` |
| `customers.services.list` / `.create` | `GET`/`POST /customers/{id}/services` | `services:read` / `services:write` |
| `services.update` / `renew` / `cancel` / `reactivate` | `PATCH /services/{id}`, `POST .../renew\|cancel\|reactivate` (If-Match) | `services:write` |
| `renewals.list` | `GET /renewals?withinDays=60` | `services:read` (+ domini solo con `domains:read`) |

### Scope dei campi del cliente (decisione documentata)

Lo schema `customer` non ha un campo PEC. Campi di **contatto e privacy** = `email`, `phone`, `addressParts` (indirizzo strutturato, da cui deriva `address`), `privacyAccepted`. Campi semplici (`customers:write`) = `kind`, `name`, `companyName`, `taxCode`, `notes`. Lo scope di `POST` e `PATCH` è una funzione delle chiavi presenti nel body: write se c'è almeno un campo semplice, contact se c'è almeno un campo di contatto, entrambi se ci sono tutti e due; un PATCH solo di email chiede solo `customers:contact`. Il servizio vuole almeno telefono o email, quindi creare un cliente richiede in pratica entrambi gli scope. `customers:read` dà sempre i campi di contatto in lettura.

Una chiave senza `customers:read` che scrive non rivede i campi di contatto nella risposta della scrittura (il DTO li omette), anche con `If-Match: *`.

### Segnalino «contatto modificato»

`updateCustomer(db, id, input, now, { byServiceAccount?, check? })`: con `byServiceAccount: true` scrive `contactChangedByServiceAt = now` se **email o telefono** cambiano (confronto sul valore salvato). Scelta: il Task 1 parlava della sola email; ho aggiunto il telefono perché è l'altra destinazione dei messaggi al cliente (link WhatsApp) e il costo di un avviso in più è basso. Nome, note, tipo, P.IVA, indirizzo e consenso non lo scrivono; una modifica fatta da una persona non lo scrive e non lo azzera; un cliente appena creato non è un «cambio». Lo scrive l'API in `customers.update`.

### ETag

- Servizio: ETag = `etagOf(toServiceDto(riga))`, uguale per ogni lettura e risposta di scrittura. `renew`/`cancel`/`reactivate`/`PATCH` lo confrontano **dentro la transazione della scrittura**: `updateService`, `cancelService`, `reactivateService`, `markServiceRenewed` hanno un ultimo parametro opzionale `check?: ServiceCheck` (`(stored: Service) => void`) chiamato con la riga letta nella transazione, prima di scrivere. Un secondo rinnovo con l'ETag vecchio risponde 412 e non scrive (test esplicito «DOUBLE RENEW»); un 412 libera l'`Idempotency-Key`.
- Cliente: l'ETag è quello del **cliente da solo** (DTO completo con contatti), non dei sotto-oggetti `jobs/services/domains` (che dipendono dagli scope e cambierebbero a ogni modifica di un progetto, dando 412 spuri). Il GET e le scritture lo mettono nell'header `ETag` dal handler.
- Modifica alla pipeline (Task 3): un handler di una operazione `etag: true` che ritorna un header `ETag` proprio lo mantiene (`pipeline.ts`, documentato in `registry/types.ts`); testato in `api-pipeline.test.ts`.

### Altre modifiche a codice esistente

- `src/server/api/pipeline.ts`: per le operazioni con `scopes` a funzione, il 428 per `If-Match` mancante viene dopo il controllo dello scope (prima era prima della validazione, quindi un chiamante senza scope vedeva 428 invece di 403; lo ha rivelato il test di sicurezza generato su `customers.update`). Per le operazioni con scope statici nulla cambia.
- `src/server/api/errors.ts`: `toApiError` converte un `ZodError` (un servizio che rivalida con il proprio schema italiano) in 422 `validation_failed` con `fields`, invece di 500.
- `src/server/customers.ts`: `getCustomer`, `listCustomersPage` (keyset `createdAt desc, id desc`), `findCustomers` ora usa `customerSearchCond` (stesso comportamento); `updateCustomer` in transazione con le opzioni sopra.
- `src/server/services.ts`: `getService` esportata, i `check`.
- `src/server/search.ts`: `searchServices` (descrizione, fornitore, nome cliente; massimo 5).
- Logica delle action: i servizi (clienti, servizi, documenti) avevano già la logica nei moduli `src/server/*`; le action (`clienti/[id]/actions.ts`, `components/service/actions.ts`) chiamano le stesse funzioni, con la nuova firma retrocompatibile. Nulla da spostare; i documenti cliente stanno in `src/server/customer-documents.ts` (non `documents.ts`, che è il PDF della scheda progetto) e il download riusa `readCustomerDocument`. Le action non sono state modificate, i loro test passano.

## Interfacce per i task successivi

- `src/server/api/pagination.ts`: `DEFAULT_LIMIT`, `MAX_LIMIT`, `limitParam` (coerce, default 50, max 100), `cursorParam`, `pageOf(itemSchema)` → `{ items, nextCursor: string | null }`, `encodeCursor(position)`, `decodeCursor(cursor, schema)` (400 `invalid_cursor`).
- `src/server/api/dto/common.ts`: `iso`, `isoOrNull`, `dateKeySchema`, `centsSchema`. `dto/customers.ts`: `customerSchema`, `toCustomerDto(row, { contacts })`, `documentSchema`, `toDocumentDto`, `customerDetailSchema`. `dto/services.ts`: `serviceSchema`, `toServiceDto`, `renewalSchema`, `toRenewalDto`. `dto/catalog.ts`, `dto/search.ts`.
- `tests/helpers/api-denylist.ts`: `DENYLIST` (regex del §8, senza distinzione di maiuscole), `denylistViolations(value)` (percorsi puntati di chiavi e valori), `expectNoDenylisted(body)`. Da chiamare sul body di ogni operazione con una fixture completa.
- Nomi di operazione per MCP: `catalog_get`, `search_get`, `customers_list`, `customers_create`, `customers_get`, `customers_update`, `customers_documents_list`, `documents_download`, `customers_services_list`, `customers_services_create`, `services_update`, `services_renew`, `services_cancel`, `services_reactivate`, `renewals_list`.

## Test e risultati

- `tests/unit/api-ops-customers.test.ts` (31): catalogo, ricerca per scope, lista con cursore, dettaglio e sotto-oggetti per scope (ETag indipendente dagli scope), creazione, PATCH (428, 412, aggiornamento parziale, scope per campo, flag del contatto, indirizzo, chiave solo scrittura), documenti (metadati, download, quota, 404, 429).
- `tests/unit/api-ops-services.test.ts` (17): lista, creazione (dominio altrui 422, validazioni, replay idempotente), PATCH, rinnovo, doppio rinnovo (412), 412 che libera la chiave, 409 su stati sbagliati, cancel/reactivate, scope, `/renewals`.
- `tests/unit/api-customers-service.test.ts` (8): servizio `updateCustomer` (flag), `listCustomersPage`, `check` nei servizi, `toApiError`/cursori/limit.
- `tests/unit/api-pipeline.test.ts` +1 (ETag dell'handler). I 145+ test generati di `api-security.test.ts` coprono ora anche le 15 nuove operazioni.
- Mutazione dopo il fatto: sostituito il `check` di `renew` con uno che non confronta: «DOUBLE RENEW» e «412 libera la chiave» falliscono. Ripristinato.
- `npx tsc --noEmit -p .` pulito; eslint su `src/server/api`, `customers.ts`, `services.ts`, `search.ts` e i test nuovi pulito.
- Suite completa: `npx vitest run` (senza `--pool=forks`): 165 file passati (1 skipped), **3190 passed, 4 skipped** (nuovi di questo task: 31 + 17 + 8 + 1 = 57). Una prima esecuzione ha avuto un mio test instabile (due clienti con lo stesso `createdAt` nel test di paginazione): corretto, 3 ripetizioni verdi, suite verde.
- TDD: codice e test scritti insieme, senza RED per modulo (come i Task 2-3); la verifica che i test mordono è la mutazione sopra.

## Dubbi

- `GET /search` per una chiave con `jobs:read` ma senza `customers:read` trova comunque i progetti il cui cliente corrisponde al termine (è `searchAll` della UI): il nome del cliente non è nella risposta, ma la corrispondenza lo lascia indovinare. Una modifica di `searchAll` con una opzione «solo progetti diretti» la chiuderebbe; non fatta perché fuori dal brief.
- `renewals.list` mostra `customerLabel` (nome del cliente) anche senza `customers:read`: serve a rendere utile l'elenco; l'email resta esclusa. Se si vuole il rigore, va tolto o filtrato.
- Il CHANGELOG usa CRLF come il resto del file; i file nuovi sotto `src/server/api` e `tests` sono LF come quelli dei Task 2-3.

## File toccati

Nuovi: `src/server/api/pagination.ts`, `src/server/api/dto/{common,customers,services,catalog,search}.ts`, `tests/helpers/api-denylist.ts`, `tests/unit/api-ops-{customers,services}.test.ts`, `tests/unit/api-customers-service.test.ts`.
Modificati: `src/server/api/ops/{catalog,search,customers,services}.ts`, `src/server/api/{pipeline,errors}.ts`, `src/server/api/registry/types.ts` (solo commento), `src/server/{customers,services,search}.ts`, `tests/unit/api-pipeline.test.ts`, `CHANGELOG.md`.

## Fix round 1: la ricerca e i rinnovi non svelano dati del cliente senza `customers:read`

- `src/server/search.ts`: `searchAll(db, q, { directOnly })` e `searchServices(db, q, { directOnly })`. Con `directOnly` non si cerca nei dati del cliente (nome, ragione sociale, email, telefono): i progetti si trovano solo per codice e titolo, i servizi per descrizione e fornitore. Default invariato (la ricerca della UI non cambia). `search.get` passa `directOnly: !customers:read`.
- `dto/services.ts` e `renewals.list`: `customerLabel` è opzionale e presente solo con `customers:read` (resta `customerId`). Controllati gli altri DTO del diff: `customerName` di ricerca era già condizionato, i sotto-oggetti del dettaglio cliente richiedono già `customers:read`, nessun altro DTO porta testo derivato dal cliente.
- Nota: una email completa come termine viene normalizzata da `searchDomains` anche come nome di dominio (`rossi.it`): è una corrispondenza sul nome del dominio (`domains:read`), non un dato del cliente.
- Test: «without customers:read a customer term finds nothing» (nome, ragione sociale, email, telefono → gruppi vuoti; i campi propri del progetto/servizio trovano ancora; con `customers:read` lo stesso termine trova il progetto), rinnovi senza e con `customers:read`.
- Comando: `npx vitest run tests/unit/search.test.ts tests/unit/api-ops-customers.test.ts tests/unit/api-ops-services.test.ts tests/unit/api-customers-service.test.ts` → 4 file, 66 test passati; con `api-security.test.ts` 5 file, 424 test passati. `tsc` ed eslint puliti. Il dubbio sulla ricerca e quello su `customerLabel` della sezione «Dubbi» sono risolti.
