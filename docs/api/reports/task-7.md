# Task 7: operazioni domains

Stato: DONE.

## Cosa è stato fatto

| Operazione | Endpoint | Scope | Note |
|---|---|---|---|
| `domains.list` | `GET /domains?q=&expiringWithinDays=&cursor=&limit=` | `domains:read` | per nome, cursore opaco |
| `domains.create` | `POST /domains` | `domains:write` | 201, ETag, lettura in background, 1 unità `costly` |
| `domains.get` | `GET /domains/{id}` | `domains:read` | ETag |
| `domains.update` | `PATCH /domains/{id}` (If-Match) | `domains:write` | un cambio nome costa 1 unità `costly` |
| `domains.whois.refresh` | `POST /domains/{id}/whois-refresh` | `domains:write` | `rateClass` costly, quota `costly` |
| `domains.check` | `POST /domains/{id}/check` | `domains:write` | `rateClass` costly, quota `costly` |

MCP: `domains_list`, `domains_create`, `domains_get`, `domains_update`, `domains_whois_refresh`, `domains_check`. Nessuna eliminazione in v1.

## Decisioni

- **userinfo**: `monitorUrl` con `user:pass@` rifiutato in ingresso con 422 (`fields.monitorUrl`) dallo schema dell'API **e** dal servizio (`domainInput`, quindi anche dalla UI: nuova regola, messaggio italiano «nome utente o password»). Il DTO passa ogni `monitorUrl` da `stripUserinfo`: le righe vecchie con credenziali non le mostrano mai (né in elenco né nel dettaglio). Un PATCH di un altro campo su una riga vecchia salva l'indirizzo senza credenziali.
- **Quota `costly` e lavoro in background**: la creazione prende 1 unità `costly` prima della scrittura e quell'unità copre sia la lettura WHOIS sia il primo controllo uptime avviati in background (stesso per un PATCH che cambia nome). Non esiste lavoro di rete dell'API fuori quota. Conseguenza accettata: una creazione che poi fallisce (409/422 dal servizio) ha già consumato l'unità; un PATCH con 412 dopo il controllo preliminare non la consuma perché `assertIfMatch` viene prima.
- **Effetti in background nel servizio**: nuova `startDomainReading(db, id, deps, { monitor, onDone })` in `src/server/domain-read.ts` (WHOIS + controllo se `monitor`, mai rifiuta, errori loggati). L'action `saveDomainAction` ora la chiama (`readInBackground` è un involucro di una riga): nessuna duplicazione.
- **Errori di rete**: `refreshDomainWhois` e `checkDomainNow` non lanciano per i fallimenti del registro o del sito, li registrano sul dominio con un vocabolario fisso (`whois.error`, `site.error`, es. «Indirizzo non consentito (rete privata)», nessun indirizzo). La risposta è quindi 200 con il DTO che li mostra. Se la funzione lancia (o `checkDomainNow` non scrive nessuno stato) → 502 `upstream_error` con testo fisso (`upstreamError()` in `errors.ts`), l'errore vero solo nel log.
- **Anti-SSRF**: nessuna modifica a `checkSite`, `publicLookup`, `allowPrivate` mai passato.
- **404 prima della quota**: `whois-refresh` e `check` controllano l'esistenza prima di consumare l'unità.
- **Cross-scope**: `customerLabel` solo con `customers:read`; `q` cerca anche nel nome del cliente solo con `customers:read` (`listDomains(..., { nameOnly })`). `GET /renewals` non toccato.
- **ETag**: sui soli campi modificabili da PATCH più `updatedAt` (`domainEtagDto`), perché il monitor scrive ogni 5 minuti e le letture WHOIS non devono dare 412. Il confronto si ripete nella transazione della scrittura (`updateDomain(..., check)`, `DomainCheck`, come per i servizi).
- **Conflitti tipizzati**: `DomainConflictError` (`kind: "duplicate" | "linked_services"`) sostituisce il parsing del messaggio; il 409 ha testo inglese fisso: il messaggio italiano nomina il cliente proprietario e non viene mai inoltrato (testato).
- Ordine dell'elenco: per nome (stabile col cursore); la UI ordina invece per problemi e scadenza.

## Interfacce

- `src/server/domain-read.ts`: `startDomainReading(db: Db, id: string, deps: Deps, opts: { monitor: boolean; onDone?: (id: string) => void }): Promise<void>`.
- `src/server/domains.ts`: `DomainConflictError`, `DomainCheck`, `updateDomain(db, id, input, now?, check?)`, `listDomains` opzione `nameOnly`.
- `src/server/api/dto/domains.ts`: `domainSchema`, `toDomainDto(row, { customerLabel? })`, `domainEtagDto`, `stripUserinfo`.
- `src/server/api/errors.ts`: `upstreamError()`.

## Test

- `tests/unit/api-ops-domains.test.ts` (41): lista (campi, scope cliente, `expiringWithinDays`, cursore, 403), dettaglio (ETag, 404, userinfo di una riga vecchia tolto, ETag stabile dopo letture), creazione (201, background avviato una volta, monitor spento, errore in background non arriva al client, replay idempotente non rilegge né ri-spende, userinfo x3 → 422 senza creare né spendere, 409 senza nome del cliente, 422 cliente/nome, quota `costly` esaurita → 429 `quota_exceeded` senza creare né leggere), PATCH (428, 412, null, cambio nome con quota, quota esaurita, userinfo, riga vecchia, 409), whois-refresh (unità presa prima della funzione, errore del registro nel DTO, 502 senza indirizzi interni né stack, 429 prima della rete, 404 non spende, 403), check (funzione reale con pagina finta, **loopback/10.x/link-local/::1/fe80/100.64 rifiutati dal vero `checkSite` senza aprire connessioni** (`node:http(s).request` spiati), nome che risolve a indirizzo privato rifiutato, 502 senza fughe, 429 prima della rete, rate limit classe costly 10/min).
- `tests/unit/domain-read.test.ts` (2), una riga in `tests/unit/domains.test.ts` (userinfo rifiutato dal servizio).
- `npx tsc --noEmit -p .` pulito; eslint su `src/server/api`, `domain-read.ts`, `domains.ts`, action `domini` e test nuovi pulito.
- Suite completa `npx vitest run`: 171 file passati (1 skipped), **3602 passed, 4 skipped**. I 145+ test generati di `api-security.test.ts` coprono le 6 nuove operazioni.
- TDD: codice e test scritti insieme, senza RED per modulo (come i task 2-6); nessuna mutazione eseguita in questo task.

## File toccati

Nuovi: `src/server/domain-read.ts`, `src/server/api/dto/domains.ts`, `tests/unit/{api-ops-domains,domain-read}.test.ts`.
Modificati: `src/server/api/ops/domains.ts`, `src/server/api/errors.ts`, `src/server/domains.ts` (CRLF mantenuto), `src/app/(app)/domini/actions.ts`, `tests/unit/domains.test.ts`, `CHANGELOG.md`.

## Dubbi

- La nuova regola «niente credenziali nell'indirizzo» vale anche per la UI (un operatore che le aveva scritte non può più salvarle). Voluta, ma è un cambio visibile.
- Una creazione rifiutata dal servizio dopo il consumo (duplicato) brucia 1 unità `costly`: evitarlo richiederebbe validare prima della quota o una transazione condivisa col contatore.
- `domains.check` può inviare gli avvisi di disservizio al team come il controllo programmato (stesso `checkDomainNow` del pulsante «Controlla ora»).
