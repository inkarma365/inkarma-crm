# Modulo F2 — Condivisioni e trasferimenti: link pubblici, email, notifiche di download, scadenze (modello: claude-sonnet-5-5)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è `docs/domini-servizi/DESIGN-FILE.md` §1, §3 e §5;
file: DESIGN.md §6 riga F2. Stub da sostituire mantenendo le firme: `src/server/files/shares.ts`. Usi il contratto
`src/server/files/types.ts` e le funzioni di F1 (`getDriver`, `normalizeDrivePath`, `zipStream`, `cleanupTempUploads`
che F1 aggiunge in `uploads.ts`: se non c'è ancora quando finisci, chiamala tramite import dinamico protetto o segnalalo).

## Obiettivo
Come WeTransfer: un link (o un'email con link personale) per scaricare file del CRM, con scadenza facoltativa,
password facoltativa, notifica al mittente quando il destinatario scarica, cancellazione dei file del trasferimento
alla scadenza.

## Codice da leggere
`src/app/s/[token]/**` e `src/server/public-job.ts` (pagina pubblica con token, stile, `noindex`),
`src/server/signature.ts` (token: hash sha256 base64url, scadenze, link già usati), `src/domain/crypto.ts`
(`encryptSecret`/`decryptSecret`), `src/server/notify.ts` e `src/server/deps.ts` (`deps.notify`, `deps.mailer`,
`deps.baseUrl`), `src/server/quote.ts` (email ai clienti), `src/lib/client-ip.ts`, `src/lib/public-paths.ts` e i suoi
test, `src/proxy.ts` (regole per le pagine pubbliche e limiti dei POST anonimi: il form della password è un POST anonimo).

## Da fare
Tutto il §5 di DESIGN-FILE. In più:
- La verifica dei percorsi scaricabili è il cuore della sicurezza: un download pubblico accetta solo un percorso
  normalizzato uguale a uno condiviso o al suo interno (`p === s || p.startsWith(s + "/")`), mai `..`, e solo se la
  condivisione è attiva (non revocata, non scaduta rispetto a `deps.now()`, file non eliminati).
- Password: scrypt con parametri espliciti (N=16384, r=8, p=1, 32 byte), salt 16 byte; cookie di sblocco firmato
  HMAC-SHA256 (`shareId.scadenza.firma`), confronto a tempo costante; limite tentativi in memoria.
- Conteggio download: solo GET che partono dal byte 0 (niente Range o `bytes=0-`); `HEAD` mai.
- Notifiche e email non devono mai far fallire il download (fire and forget con log).
- Email ai destinatari senza HTML, oggetto «<Mittente> ti ha inviato <N> file — <azienda>»; usa `deps.baseUrl` per i link.
- `runShareMaintenance`: idempotente, a lotti (max 50 per giro), errori di un archivio non bloccano gli altri; per le
  condivisioni scadute con `deleteFilesOnExpiry` cancella i `paths` (tutti dentro `Trasferimenti/`: rifiuta di
  cancellare altro, difesa in profondità) e segna `filesDeletedAt`.

## Test (vitest)
`tests/unit/shares-*.test.ts` con DB in memoria, `testDeps` e un driver finto in memoria che implementa
`StorageDriver` (non dipendere dall'implementazione di F1): creazione (validazioni, token generico e personali,
email inviate e fallite, password mai nell'email), `resolveShareToken` (scaduto, revocato, file eliminati, token
sconosciuto, token di destinatario), verifica dei percorsi (tentativi di uscita), conteggio download e notifiche
(primo download per destinatario, limite orario per il link generico, Range non conteggiate), password e cookie
(firma manomessa, scaduta, di un'altra condivisione, limite tentativi), manutenzione (cancella solo i trasferimenti
scaduti, idempotente, rifiuta percorsi fuori `Trasferimenti/`), `public-paths` aggiornato.
