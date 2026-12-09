# Task 12: documentazione e verifica finale

Stato: DONE_WITH_CONCERNS (e2e non eseguibili su questa macchina, vedi sotto).

## Cosa è stato fatto

- `docs/api/README.md` (nuovo, in italiano): creazione della chiave (`/impostazioni/api`, mostrata una volta, scadenza, CIDR),
  autenticazione solo Bearer (chiave in query = 400 `api_key_in_query`), tabella degli scope, `Idempotency-Key` e `If-Match` con
  esempi curl, formato degli errori con tabella degli status, rate limit e quote con i numeri del codice, coda di approvazione,
  posta (solo bozze, «Proposta dall'agente»), MCP (endpoint, header, esempi `.mcp.json`, `claude mcp add`, Claude Desktop con ponte
  stdio; operazioni binarie solo REST), contenuti `untrusted`, procedura per chiave compromessa.
- Tabella degli scope verificata contro il registro: ho eseguito un test temporaneo (poi cancellato) che stampava id, metodo, percorso,
  scope, classe e `bodyKind` di tutte le operazioni (63) e ho confrontato con `API_SCOPES`.
- `docs/deploy.md`: nuova sezione «API esterna per agenti AI» (`API_KEY_PEPPER`, `API_DISABLED`, `API_WORKER`, nginx con
  `proxy_cache off`, `proxy_buffering off`, `proxy_read_timeout 150s`, `client_max_body_size 10m`, `Content-Length`, IP del chiamante),
  una riga nella tabella «Rotazione delle chiavi» e due righe in «Problemi frequenti».
- `docs/api/DESIGN.md` §11 corretto: pacchetto `@modelcontextprotocol/server` 2.5.0, batch massimo 20, misurazione di `initialize`,
  `ping`, `tools/list`, operazioni binarie escluse, errori come `isError`. (La classe `triage` era già nella specifica.)
- `CHANGELOG.md`: sezione «API esterna per agenti AI» riscritta e raggruppata (dati, variabili, identità, pipeline, admin,
  operazioni, approvazioni, posta, MCP).

## Fatti verificati sul codice (differenze con la specifica o punti non ovvi)

- IP del chiamante: `clientIp()` in `src/lib/client-ip.ts`. Con `TRUSTED_PROXY_HOPS` vuota conta solo `X-Real-IP`
  (`X-Forwarded-For` ignorato); con N >= 1 conta `X-Forwarded-For`. Documentato così.
- Pepper: solo `pepperVersion` 1 (`CURRENT_PEPPER_VERSION`, `getPepper` lancia per altre versioni). Non esiste una procedura di
  rotazione: la documentazione dice che cambiarlo invalida tutte le chiavi.
- Upload: 9 MB (`API_UPLOAD_MAX` in `src/lib/public-paths.ts`, `UPLOAD_BODY_MAX` in `request-body.ts`); foto 8 MB; nginx 10m basta.
- Stati di `api_action`: anche `approved` (in esecuzione), non citato nella specifica.
- Il timeout di 120 s di `mail.drafts.generate` supera il `proxy_read_timeout` predefinito di nginx (60 s): documentato.
- Revoca e disattivazione dell'account annullano già le richieste `pending` (`keys.ts`, `service-accounts.ts`); il runbook chiede di
  rifiutare a mano solo le altre sospette e di verificare quelle già approvate.

## Verifica finale (nell'ordine richiesto)

1. `npx tsc --noEmit`: exit 0, nessun errore.
2. `npx eslint src/server/api src/app/api tests/unit/api-*`: exit 0, nessun avviso.
3. `npx vitest run`: 176 file passati, 1 saltato; 4007 test passati, 4 saltati.
4. `npx next build`: exit 0, «Compiled successfully»; rotte `ƒ /api/mcp` e `ƒ /api/v1/[...path]` presenti. Il log mostra
   `BetterAuthError: You are using the default secret` durante la raccolta delle pagine (manca `BETTER_AUTH_SECRET` nella shell,
   già noto dal Task 11, non legato all'API).
5. `npx playwright test tests/e2e/api-keys.spec.ts tests/e2e/approvazioni.spec.ts`: 3 falliti, 3 saltati, tutti per l'errore noto
   `/home/t3code/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell: error while loading shared libraries: libnspr4.so: cannot open shared object file: No such file or directory`.
   Nessuna libreria installata, nessun sudo. Gli e2e vanno rieseguiti su una macchina con le librerie di sistema di Chromium.

## File

`docs/api/README.md` (nuovo), `docs/deploy.md`, `docs/api/DESIGN.md`, `CHANGELOG.md`, `docs/api/reports/task-12.md`.

## Concerns

- E2e Playwright non verificati su questa macchina (limite dell'ambiente, non del codice).
- La configurazione di Claude Desktop con `mcp-remote` è un ponte di terzi non provato qui; l'ho segnalato nel testo.
- Nessun difetto reale emerso dalla verifica.

## Fix round 1 (solo documentazione)

1. README e CHANGELOG: la frase sull'eliminazione è riscritta. L'API non elimina clienti, progetti, file, domini o email; può
   scartare le proprie bozze, togliere un assegnatario e, con `jobs:close`, chiudere/annullare un progetto (elimina gli eventi
   futuri collegati).
2. Runbook passo 4: revoca e disattivazione dell'account annullano già le richieste `pending`; il rifiuto a mano vale per altre
   chiavi; limiti di `/approvazioni` (nessun filtro per chiave, ultimi 30 giorni, una richiesta approvata non si rifiuta).
3. Runbook passo 5 nuovo: Registro filtrato per chiave e per `customers.update`/`customers.create`, segnalino
   `contactChangedByServiceAt` e avviso nelle approvazioni. I passi successivi sono rinumerati (7 e 8).
4. Tabella scope: `GET /tasks` con `jobId` richiede anche `jobs:read`.
5. DESIGN.md §11: aggiunto lo stato `approved` di `api_action`.
6. nginx: `location ~ ^/api/(v1/|mcp$)`; sintassi valida (nessuna graffa, il `$` finale non è una variabile perché seguito da `)`).
Non ho rieseguito i test (solo documenti).
