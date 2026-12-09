# Task 9: operazioni files (drive)

Stato: DONE.

## Cosa è stato fatto

- Modifiche lasciate non committate dal tentativo interrotto: riviste e **tenute** (corrette e in linea con il brief), con un difetto sistemato (`webdav-driver.ts` usava `DriveExistsError` senza importarlo). Ora coperte da test.
  - `paths.ts`: `DriveExistsError` (UserError tipizzato).
  - `types.ts` / `local-driver.ts` / `webdav-driver.ts`: `write(path, body, size?, { exclusive? })` e `mkdir(path, { exclusive? })`. Locale: creazione esclusiva atomica con `link(2)` (EEXIST), fallback controllo + rename dove i hard link non ci sono; `move` di un file via `link` + `unlink` (niente sostituzione silenziosa). WebDAV: controllo `stat` prima e `If-None-Match: *`; `mkdir` esclusivo via MKCOL (405 esiste, 409 manca il genitore). `move` e 412 ora lanciano `DriveExistsError`.
- Fix in `local-driver.ts` `isInside`: un nome che inizia con `..` (es. `.._d.txt`) non è più scambiato per uscita dalla radice (prima `startsWith("..")`).
- `src/server/api/dto/files.ts`: `storageSchema`, `driveEntrySchema`, `toDriveEntryDto` (allowlist; il nome sta sotto `untrusted`).
- `src/server/api/ops/files.ts`: 6 operazioni nuove (sotto), `shares.create` (Task 8) invariata nel file.
- `pipeline.ts`: `Content-Disposition` dei download ora usa `contentDisposition` di `src/server/files/http.ts` (RFC 6266, `filename*` con `'()*` codificati, virgolette e controlli mai nell'header).

| Operazione | Endpoint | Scope | Note |
|---|---|---|---|
| `files.list` | `GET /files?storage=&path=&cursor=&limit=` | `files:read` | ordinato per nome, cursore opaco `{n}`; 404 se cartella mancante o è un file |
| `files.download` | `GET /files/download?storage=&path=` | `files:read` | stream, `consumeQuota("download_bytes", size)` prima dello stream; 404 per mancante, cartella, link |
| `files.upload` | `POST /files/upload?storage=&path=` (raw) | `files:write` | ≤ 9 MB (413 dalla pipeline); 409 se esiste, 404 se manca la cartella; controlli economici prima, poi `upload_bytes`, poi scrittura esclusiva; 201 |
| `files.folders.create` | `POST /files/folders` `{storage,path}` | `files:write` | mkdir esclusivo non ricorsivo, 201 |
| `files.rename` | `POST /files/rename` `{storage,path,newName}` | `files:write` | `newName` sanificato con `sanitizeEntryName` (gli slash diventano `_`), 409 se esiste |
| `files.move` | `POST /files/move` `{storage,path,destination}` | `files:write` | `destination` = cartella esistente (vuoto = radice), nome mantenuto, 409 se esiste, 422 dentro sé stessa |

Percorsi: `normalizeDrivePath` (esistente) ovunque; `..`, backslash, NUL e controlli → 422; `/etc/x` è relativo alla radice del drive; `%2e%2e` resta un nome letterale. Percorso vuoto (radice) → 422 dove serve un elemento. Nessuna creazione di condivisioni (resta `shares.create` → coda di approvazione). Nessun helper di magic bytes generico esiste per i file del drive: non applicato (il tipo servito è quello dell'estensione, con `nosniff` già impostato dalla pipeline).

## Interfacce per i task successivi

Nomi MCP: `files_list`, `files_download`, `files_upload`, `files_folders_create`, `files_rename`, `files_move`. `StorageDriver.write/mkdir` con `opts.exclusive`; `DriveExistsError` da `@/server/files/paths`.

## Test

- `tests/unit/api-ops-files.test.ts` (20): upload (201, 409 stesso percorso con contenuto intatto, 409 su cartella, 404 senza genitore, sottocartella, traversal `..`/backslash/NUL/`%2e%2e`/assoluto, symlink verso l'esterno, 429 quota senza scrittura, 409 che non consuma quota, 413 oltre 9 MB, storage ignoto 422, 403 con solo read), list (cursore su 6 voci, sottocartella, 404, cursore errato 400, traversal 422, 403, denylist), download (stream, `Content-Disposition` sicuro, 429, 404 mancante/cartella/link, 422), folders/rename/move (201, 409, 404, 422, scope, nessuna scrittura fuori radice, denylist su ogni risposta).
- `tests/unit/files-drivers-exclusive.test.ts` (9): contratto «mai sovrascrivere» per `LocalDriver` e `WebDavDriver` (fake WebDAV) e gara atomica locale (un file che compare durante la scrittura non viene sostituito).
- TDD: i test sono stati scritti dopo il codice del tentativo precedente (che era non committato). Mutazione per mostrare che mordono: tolta la chiamata a `linkExclusive` (rename semplice) → il test di gara fallisce (`× a file appearing after the first check is not replaced`), ripristinata. Il test sui nomi `..x` ha fallito sul vecchio `isInside` (422 `Percorso non valido`) e passa dopo il fix.
- `npx tsc --noEmit -p .` pulito; eslint su `src/server/api`, `src/server/files`, `tests/unit` senza errori (un warning preesistente in `mail-sync.test.ts`).
- Suite completa: `npx vitest run` → 174 file passati (1 skipped), **3792 passed, 4 skipped**.

## File toccati

Nuovi: `src/server/api/dto/files.ts`, `tests/unit/api-ops-files.test.ts`, `tests/unit/files-drivers-exclusive.test.ts`.
Modificati: `src/server/api/ops/files.ts`, `src/server/api/pipeline.ts`, `src/server/files/{local-driver,paths,types,webdav-driver}.ts`, `CHANGELOG.md`.

## Dubbi

- WebDAV: l'esclusività è controllo + `If-None-Match`, con una finestra di gara residua se il server ignora l'header (documentato nel codice).
- Playwright e2e non eseguibile su questa macchina; non toccato.
- Nessun controllo magic bytes (nessun helper adatto ai file generici del drive).
