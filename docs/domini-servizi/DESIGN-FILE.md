# File e trasferimenti (Dropbox / WeTransfer interno) — design

Menu «File e trasferimenti» (`/file`, voce già in `nav-items.ts`). Regole generali, stack, vincoli di
lavoro in parallelo e formato del resoconto: come `DESIGN.md` §2 e `prompts/_comune.md`.

## 1. Cosa deve fare

Funzioni di base di Dropbox e WeTransfer, per il team (utenti del CRM) e per destinatari esterni:

- **Due archivi**: «Disco del server» (cartella locale `FILES_LOCAL_ROOT`, default `${DATA_DIR}/files`) e
  «Hetzner Storage Box» (WebDAV su HTTPS, cartella radice `HETZNER_WEBDAV_ROOT`). Si sceglie con due schede.
  Attenzione: il disco del server di produzione è quasi pieno, i file grandi vanno su Hetzner (l'interfaccia lo dice).
- **Sfoglia** cartelle (briciole di pane), **carica** (trascina e rilascia, più file, barra di avanzamento, file
  grandi a pezzi), **nuova cartella**, **rinomina**, **sposta**, **elimina** (conferma), **scarica** (file singolo
  con supporto Range; più elementi o cartelle come ZIP), spazio usato/libero quando disponibile.
- **Condividi** un file o una cartella esistente con un **link** pubblico: scadenza facoltativa, password
  facoltativa, invio per email a uno o più destinatari con messaggio, notifica quando viene scaricato.
- **Nuovo trasferimento** (WeTransfer): carica file → titolo, messaggio, destinatari, scadenza (1, 3, 7, 14, 30
  giorni, 3 mesi, data a scelta, nessuna; default 7 giorni) → invio. I file finiscono in
  `Trasferimenti/<data>-<titolo>-<id>/` e **alla scadenza vengono eliminati** (se l'opzione è attiva, default sì).
- **Notifica di download**: chi ha creato la condivisione riceve push + email (preferenze utente, `deps.notify`)
  al primo download di ogni destinatario e, per il link generico, al massimo una volta l'ora.
- Elenco «Condivisioni e trasferimenti»: stato (attivo, scaduto, revocato), scadenza, download (chi e quando),
  copia link, reinvia email, revoca, prolunga scadenza, elimina.
- Collegamento facoltativo a un **cliente** del CRM (il destinatario può essere l'email del cliente).

## 2. Configurazione (variabili d'ambiente)

| Variabile | Significato |
| --- | --- |
| `FILES_LOCAL_ROOT` | cartella dei file locali; default `${DATA_DIR}/files` |
| `HETZNER_WEBDAV_URL` | es. `https://<utente>.your-storagebox.de` (senza Hetzner configurato la scheda mostra «Non configurato») |
| `HETZNER_WEBDAV_USER` / `HETZNER_WEBDAV_PASS` | credenziali WebDAV (solo nel `.env`, mai nel codice, nei log o nei messaggi) |
| `HETZNER_WEBDAV_ROOT` | cartella radice sul box, es. `/crm-file`; il CRM non esce mai da qui |
| `FILES_MAX_UPLOAD_MB` | dimensione massima di un file caricato, default 4096 |

In sviluppo sono già in `.env.local` (non versionato): **non stamparle e non copiarle altrove**. Per i test
unitari WebDAV non si usa la rete: c'è un server WebDAV finto in-process (vedi F1). Un test d'integrazione
reale facoltativo può girare solo se `HETZNER_WEBDAV_URL` è impostato, scrivendo e cancellando dentro
`<ROOT>/_test-<random>/`.

## 3. Modello dati (già in `src/db/schema.ts`, stessa migrazione dei domini)

`file_share` (link o trasferimento: `paths`, `tokenHash`+`tokenEnc`, `passwordHash`, `expiresAt`,
`deleteFilesOnExpiry`, `notifyOnDownload`, `customerId`, contatori, `revokedAt`, `expiredAt`, `filesDeletedAt`),
`file_share_recipient` (email, token personale, stato email, primo download, contatore),
`file_share_download` (ogni download: chi, cosa, quando, IP, user agent). L'albero dei file **non** è nel DB:
la fonte è l'archivio stesso.

Token: 32 byte casuali base64url; nel DB `sha256` (ricerca) e cifrato con `encryptSecret` di
`src/domain/crypto.ts` (per ricopiare il link). Link pubblico: `${PUBLIC_BASE_URL}/t/<token>`.

## 4. F1 — Archivi, caricamento, download (`src/server/files/**` tranne `shares*`, `src/app/api/drive/**`)

Contratto in `src/server/files/types.ts` (`StorageDriver`, `DriveEntry`) e stub `storage.ts`, `zip.ts`.

- `normalizeDrivePath`, `sanitizeEntryName` (vedi stub); nomi in conflitto → «nome (1).ext».
- `local-driver.ts`: `node:fs/promises`, ogni percorso risolto e verificato dentro la radice anche dopo
  `realpath` (niente uscita con link simbolici), `space()` con `fs.statfs`.
- `webdav-driver.ts`: `fetch` con Basic auth, `PROPFIND` (Depth 1, parsing XML minimale senza dipendenze:
  `href` decodificato, `getcontentlength`, `getlastmodified`, `resourcetype/collection`, quota RFC 4331 se
  presente), `GET` con `Range`, `PUT` in streaming (`duplex: "half"`), `MKCOL` ricorsivo, `MOVE` con
  `Destination` e `Overwrite: F`, `DELETE`. Segmenti codificati con `encodeURIComponent`, la radice
  `HETZNER_WEBDAV_ROOT` sempre come prefisso, gli `href` restituiti ricondotti a percorsi relativi e scartati se
  fuori radice. Timeout per le operazioni brevi (15 s); nessun timeout fisso sui trasferimenti lunghi ma
  abort se il client si disconnette. Errori 401/403/507 in italiano («Credenziali Hetzner non valide»,
  «Spazio esaurito su Hetzner»). Le credenziali non compaiono mai negli errori.
- `zip.ts`: ZIP in streaming senza file temporanei (ZIP64 per file > 4 GB o archivi grandi; `zlib.crc32` di
  Node 22). Si può scrivere a mano (preferito) oppure usare `yazl` (JS puro) se motivato nel resoconto.
- `uploads.ts`: caricamento a pezzi da 8 MB (sotto i limiti di nginx e del proxy Next):
  `POST /api/drive/upload` `{storage, dir, name, size}` → `{uploadId, chunkSize}`;
  `PUT /api/drive/upload/<uploadId>?index=<n>` (corpo binario) → `{received}`;
  `POST /api/drive/upload/<uploadId>/complete` → `{path}` (assembla il file temporaneo in
  `${DATA_DIR}/tmp/uploads/<uploadId>` e lo scrive con `driver.write`, nome libero nella cartella);
  `DELETE /api/drive/upload/<uploadId>` annulla. Controlla `FILES_MAX_UPLOAD_MB` e lo spazio libero del disco
  locale (anche per i temporanei) prima di accettare. Sessioni di upload in memoria (un solo processo pm2) con
  scadenza 24 h; `cleanupTempUploads(now)` esportata (la chiama la manutenzione).
- Route (sessione obbligatoria, `requireUser`-equivalente per le route come in `src/app/api/files/[id]/route.ts`):
  `GET /api/drive/list?storage=&path=` → `{entries, space}`; `GET /api/drive/download?storage=&path=` (file,
  `Range`, `Content-Disposition: attachment; filename*=UTF-8''…`, `nosniff`, CSP `sandbox`);
  `GET /api/drive/zip?storage=&path=<p>&path=<p2>` → ZIP; `GET /api/drive/check?storage=`.
  Verifica `src/proxy.ts` e `src/server/body-limit.ts`: le PUT dei pezzi da 8 MB devono passare (sessione
  presente) e le altre regole restare invariate.
- Funzioni server per le azioni dell'interfaccia (F3 le chiama da server actions): `makeDir(storage, parent,
  name)`, `renameEntry(storage, path, newName)`, `moveEntries(storage, paths, destDir)`, `deleteEntries(storage,
  paths)` in `src/server/files/drive.ts`, con controlli (non spostare una cartella dentro sé stessa, non toccare
  la radice).
- `.env.example`: le variabili del §2 con commenti; `src/lib/env-check.ts`: se una sola delle `HETZNER_WEBDAV_*`
  è impostata, errore di configurazione chiaro.

## 5. F2 — Condivisioni, pagina pubblica, email, notifiche (`src/server/files/shares*.ts`, `src/app/t/**`, `src/app/api/t/**`)

Stub in `src/server/files/shares.ts` (firme da mantenere).

- `createShare`: valida (zod, messaggi italiani: titolo, almeno un percorso esistente nell'archivio, email
  valide e max 20, scadenza futura, password 6–128 caratteri), crea token generico + uno per destinatario,
  `passwordHash` con `crypto.scrypt` (salt casuale, confronto `timingSafeEqual`), inserisce, poi invia le email
  (una per destinatario, link personale; stato `in_invio` → `inviata`/`errore`). Email in testo semplice:
  mittente (nome dell'utente), titolo, messaggio, elenco file (max 20 righe + «e altri N»), dimensione totale,
  scadenza, link, «protetto da password: la password te la comunica <mittente>» se c'è (la password **non** va
  mai nell'email). Firma con `getSettings(db).company.name`.
- Altre funzioni: `listShares(db, filter)`, `getShareDetail(db, id)` (con destinatari e ultimi download),
  `revokeShare`, `extendShare(db, id, expiresAt)`, `resendShareEmail(db, recipientId, deps)`,
  `addRecipients`, `deleteShare` (per i trasferimenti cancella anche i file), `shareUrl(token)`,
  `revealShareLink(db, id)` (decifra il token), `resolveShareToken(db, token)` → share (+ destinatario) oppure
  motivo (`non_trovato`, `scaduto`, `revocato`, `file_eliminati`).
- `prepareTransferFolder` e `runShareMaintenance` (scadenze: `expiredAt`, cancellazione dei file se
  `deleteFilesOnExpiry` → `filesDeletedAt`; più `cleanupTempUploads` di F1). La manutenzione la aggancia
  l'orchestratore al worker ogni 15 minuti.
- Pagina pubblica `/t/[token]` (fuori dal layout dell'app, stile della pagina pubblica `src/app/s/[token]`):
  logo/nome azienda, titolo, messaggio, mittente, elenco file con dimensioni (cartelle espanse, max 500 voci),
  «Scarica tutto» (ZIP) e download singoli, scadenza («disponibile fino al …»), stati chiari per link scaduto,
  revocato o file eliminati. Password: form → verifica (limite di 10 tentativi l'ora per condivisione e IP, in
  memoria) → cookie HttpOnly, Secure in produzione, `SameSite=Lax`, `Path=/`, firmato HMAC con chiave derivata da
  `SECRETS_KEY` (o `BETTER_AUTH_SECRET`), valido 12 h e legato alla condivisione. `noindex`, nessun dato del CRM
  oltre a quelli della condivisione.
- Download pubblici: `GET /api/t/<token>/file?path=` (solo percorsi dentro quelli condivisi: verifica di
  prefisso su percorsi normalizzati) e `GET /api/t/<token>/zip`. Ogni download: riga `file_share_download`
  (IP con `src/lib/client-ip.ts`), contatori, primo download del destinatario → notifica; link generico →
  notifica con limite di una l'ora (`lastNotifiedAt`). Notifica: titolo «File scaricati: <titolo>», corpo
  «<email o "Qualcuno con il link"> ha scaricato <nome file | tutti i file>», url `/file/condivisioni/<id>`.
  Le richieste `HEAD`/Range successive dello stesso file non contano come nuovi download (conta solo la richiesta
  che parte da 0).
- `src/lib/public-paths.ts`: aggiungi `/t/` e `/api/t/` ai prefissi pubblici (e test esistenti aggiornati).

## 6. F3 — Interfaccia (`src/app/(app)/file/**`, `src/components/files/**`)

- `/file?storage=locale|hetzner&path=…`: schede archivio (con stato «Non configurato»/«Non raggiungibile»),
  briciole di pane, elenco (icona per tipo, nome, dimensione, data; cartelle prima; ordinamento per nome/data/
  dimensione), selezione multipla con barra azioni (Scarica/ZIP, Condividi, Sposta, Elimina), menu per riga
  (Scarica, Condividi, Rinomina, Sposta, Elimina), «Nuova cartella», «Carica» + area di rilascio con coda e
  avanzamento per file (pezzi da 8 MB, annulla, riprova un pezzo fallito fino a 3 volte), spazio libero.
  Su mobile: elenco a schede, azioni in un menu, target tattili da 44 px.
- Finestra «Condividi»: titolo (default nome dell'elemento), scadenza (1/3/7/14/30 giorni, 3 mesi, data, mai),
  password facoltativa, destinatari (email multiple, suggerimento del cliente collegato), messaggio, cliente
  collegato (ricerca clienti come nella presa in carico), «Avvisami quando scaricano»; al termine mostra il link
  con «Copia».
- «Nuovo trasferimento» `/file/trasferimento`: passo 1 scelta archivio (default Hetzner se configurato) e file,
  passo 2 dati come «Condividi» con «Elimina i file alla scadenza» (attivo), invio: `prepareTransferFolder` →
  caricamento nella cartella → `createShare({kind: "trasferimento"})` → schermata finale con link.
- «Condivisioni e trasferimenti» `/file/condivisioni` (elenco con filtri attivi/scaduti/tutti, per utente) e
  dettaglio `/file/condivisioni/[id]` (file, destinatari con stato email e download, cronologia download, azioni
  copia link, reinvia, aggiungi destinatari, prolunga, revoca, elimina).
- Server actions in `src/app/(app)/file/actions.ts` (validazione dell'input non fidato, `requireUser`,
  `revalidatePath`); chiamate a F1 (drive.ts e route di upload) e F2 (shares.ts).
