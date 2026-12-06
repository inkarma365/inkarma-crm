# Modulo F1 — Archivi (disco del server + Hetzner WebDAV), caricamento a pezzi, download e ZIP (modello: claude-sonnet-5-5)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è `docs/domini-servizi/DESIGN-FILE.md` §2 e §4; file:
DESIGN.md §6 riga F1. Contratto: `src/server/files/types.ts` (non modificarlo: se serve, proponilo nel resoconto) e
stub `src/server/files/storage.ts`, `src/server/files/zip.ts` (mantieni le firme).

## Obiettivo
Il CRM diventa un piccolo Dropbox: due archivi (cartella del server e Hetzner Storage Box via WebDAV) con le stesse
operazioni tramite un'unica interfaccia `StorageDriver`, caricamento affidabile di file grandi a pezzi, download con
Range e ZIP in streaming. Gli altri agenti (F2 condivisioni, F3 interfaccia) usano il tuo codice in parallelo: rispetta
il contratto alla lettera.

## Sicurezza (non negoziabile)
- Nessun percorso fuori dalla radice: `normalizeDrivePath` su ogni input, verifica di contenimento nel driver locale
  anche dopo `realpath` (link simbolici), `href` WebDAV ricondotti alla radice e scartati se fuori.
- Credenziali Hetzner solo da `process.env` (in sviluppo sono in `.env.local`, che Next carica): **non stamparle mai**,
  né in log, errori, test, resoconto. Non leggere `.env.local` con strumenti che ne mostrano il contenuto; se ti serve
  sapere se sono impostate, controlla la presenza delle variabili da Node senza stamparne il valore.
- Tutte le route `/api/drive/**` richiedono la sessione (come `src/app/api/files/[id]/route.ts`), rispondono
  `Cache-Control: no-store` (tranne i download, `private`), download con `nosniff` e CSP `sandbox`.

## Da fare
1. `storage.ts` (normalizzazione, `configuredStorages`, `getDriver` con cache per processo), `local-driver.ts`,
   `webdav-driver.ts` (dettagli in DESIGN-FILE §4: PROPFIND con parsing XML minimale e robusto ai namespace `D:`/`d:`/
   senza prefisso, PUT in streaming, MKCOL ricorsivo che ignora 405 «esiste già», MOVE con `Overwrite: F`, DELETE,
   GET con Range, quota RFC 4331 se il server la dà).
2. `zip.ts`: ZIP in streaming, ZIP64 quando serve, nomi UTF-8 (flag bit 11), cartelle vuote incluse, data/ora DOS,
   compressione store per i formati già compressi (jpg, png, zip, mp4, pdf…) e deflate per gli altri (o sempre store:
   motiva). Testa che il risultato si apra (decomprimilo nel test con un lettore minimale o con `unzip -t` se presente
   nel sistema, saltando il test se manca).
3. `uploads.ts` + route di upload (DESIGN-FILE §4) e `drive.ts` (makeDir, renameEntry, moveEntries, deleteEntries).
4. Route `list`, `download`, `zip`, `check`.
5. `.env.example` e `src/lib/env-check.ts` (+ test esistenti di env-check aggiornati/estesi).
6. Leggi `src/proxy.ts`, `src/server/body-limit.ts`, `next.config.ts` e la guida Next in `node_modules/next/dist/docs/`
   sui limiti del corpo di proxy/route handler: assicurati che una PUT da 8 MB autenticata arrivi intera alla route
   (scrivi un test unitario della regola se la modifichi).

## Test (vitest, niente rete esterna)
`tests/helpers/fake-webdav.ts`: piccolo server WebDAV in-process (`node:http` su 127.0.0.1, porta 0) su una cartella
temporanea che implementa PROPFIND/GET(+Range)/PUT/MKCOL/MOVE/DELETE con Basic auth, per testare `webdav-driver` come
`local-driver` con la **stessa batteria di test** (list, stat, read con range, write in streaming di 20 MB, mkdir,
move con conflitto, remove ricorsivo, walk, percorsi malevoli `../`, `%2e%2e`, nomi Unicode e con spazi).
Test di `normalizeDrivePath`/`sanitizeEntryName`, flusso di upload (init → pezzi fuori ordine → complete, pezzo
mancante, dimensione sbagliata, annullamento, pulizia temporanei), ZIP (contenuti e CRC).
Facoltativo: `tests/unit/files-hetzner-live.test.ts` eseguito solo se `HETZNER_WEBDAV_URL` è nell'ambiente
(`describe.skipIf`), che lavora in `<root>/_test-<random>/` e cancella tutto alla fine; lancialo una volta a mano con le
variabili di `.env.local` caricate da Node (es. `node --env-file=.env.local` non funziona con vitest: usa
`dotenv`-free, ad esempio un piccolo `process.loadEnvFile(".env.local")` in un setup locale del test, senza stampare
nulla) e riporta solo l'esito.
