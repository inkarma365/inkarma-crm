# Revisione Kimi K3.1 Pro del progetto API esterna — ricostruzione

Kimi ha analizzato la proposta e verificato il codice per 72 minuti (12:49–14:01 UTC, 8/12/2026), ma il run è fallito mentre scriveva il report finale. Questo documento è ricostruito da Claude a partire dalle note di analisi di Kimi nel thread. Le citazioni file:riga sono quelle verificate da Kimi.

**Verdetto di Kimi:** la base è buona (wrapper unico, chiave mostrata una volta, HMAC, DTO espliciti, scope, niente cookie, no-store). Non è pronta per scrittura e invio così com'è. Si può partire con la sola lettura dopo aver corretto i punti bloccanti.

## A. Falle e lacune

### Alta

- **A1. Scope aggirabili tramite dati annidati.** `GET /search` restituisce nomi di clienti, titoli di progetti e domini anche a chi ha solo `search:read`. Lo stesso vale per il dettaglio cliente (progetti e servizi annidati), per il contesto CRM nei messaggi di posta e per le bozze (`DraftView.original.bodyText` espone il corpo dell'email originale a chi ha solo `mail:draft`).
  - Correzione: una matrice di capacità per ogni endpoint, la ricerca filtrata per scope (eliminare `search:read`, servono `customers:read`/`jobs:read`/`domains:read`), sotto-oggetti inclusi solo con lo scope corrispondente, test.
- **A2. Effetti esterni immediati non coperti dal ritardo della posta.** Il ritardo vale solo per `mail:send`. Restano immediati `jobs:notify` (preventivo e ricevuta via email, link di firma), `files:share` (email ai destinatari e link pubblico) e `sendReceiptEmail` (invia sempre, senza stato per deduplicare).
  - Correzione: tutti gli effetti verso l'esterno passano da un'unica coda differita (outbox) con annullamento.
- **A3. Quote che contano le richieste invece dei destinatari.** Una bozza ammette fino a 100 destinatari (`src/domain/mail/validation.ts:40`): con 50 invii al giorno si arriva a 5.000 destinatari. Una condivisione ammette fino a 20 destinatari (`src/server/files/shares.ts:61`): 20 condivisioni fanno 400 email.
  - Correzione: quote per destinatario, tetto basso per bozza via API (per esempio 5), niente BCC.
- **A4. Prompt injection: il marcatore `untrusted` non basta.** Un'email malevola letta dall'agente può fargli creare condivisioni, inviare preventivi o modificare il contatto email di un cliente, e poi usare quel contatto come destinatario "noto". Gli URL di disiscrizione presi dalle email sono URL non fidati: un agente che ha anche un fetch generico li può seguire (SSRF lato agente). Inoltre il markdown con immagini remote, se renderizzato, esfiltra dati.
  - Correzione: non mettere nella stessa chiave la lettura di contenuti non fidati e invio/condivisione, oppure richiedere approvazione umana legata alla versione. Destinatari da una allowlist verificata. Solo testo semplice, niente HTML.
- **A5. L'approvazione "umana" la può dare l'agente stesso.** `approveDraft` controlla soltanto che l'utente non sia bannato (`assertPerson`): con `mail:send`, l'account di servizio si approva da solo. L'endpoint di invio non richiede la versione (If-Match). `approveDraft` accetta `sendAt` fino a 60 secondi nel passato, quindi l'adapter deve imporre il ritardo minimo. Annullare un invio rientra in `mail:draft`.
  - Correzione: principal di servizio distinto, flusso "proponi per approvazione" e approvazione solo da sessione UI.
- **A6. Idempotenza con race e conservazione di segreti.**
  - `POST /services/{id}/renew` non è idempotente: ogni chiamata avanza di un periodo (`markServiceRenewed`, servizi righe 97-117). Un retry fa un doppio rinnovo.
  - Sono duplicabili anche note, eventi, condivisioni e ricevute.
  - `quote` con `allowSame` incrementa la versione se manca `expectedVersion`.
  - Correzione:
    - Idempotency-Key obbligatoria su tutte le mutazioni, con TTL di 7 giorni.
    - Prenotazione atomica (stato pending, vincolo unique), hash di metodo, rotta e body grezzo, gestione dei crash.
    - Validare il body prima di prenotare la chiave.
    - Non memorizzare nelle risposte salvate token o URL pubblici.
- **A7. Rate limit e audit.**
  - Nell'ordine del wrapper proposto il controllo degli scope viene prima del rate limit: una chiave valida può generare 403 senza limite, e ogni 403 scrive su DB. Lo stesso per i 429, anche loro registrati.
  - Una `Map` in memoria si azzera a ogni riavvio, non è condivisa durante l'overlap del reload PM2 e non è limitata (botnet).
  - Correzione:
    - Rate limit subito dopo l'autenticazione.
    - Quote giornaliere persistenti in SQLite, con prenotazione atomica.
    - Mappa LRU limitata; registrazione aggregata dei 401, 403 e 429.
    - Nginx come limite esterno.
- **A8. Nessun controllo per singola risorsa.** Un account di servizio vede tutti i clienti, tutti i file e tutte le caselle a cui ha accesso.
  - Correzione: vincoli opzionali per chiave (caselle, prefisso di percorso dei file), campi contatto, economici e legali separati in scope dedicati, eliminazioni escluse dalla v1.
- **A9. Fuga di token nei DTO e nei file binari.**
  - Sono esposti:
    - `sendQuote` restituisce il token (righe 126 e 217).
    - `changeStatus` restituisce l'URL WhatsApp con il token (riga 262).
    - Il PDF della ricevuta contiene un QR pubblico nella copia cliente; il default `copies=both` lo include.
    - L'elenco delle condivisioni contiene `tokenHash`, `tokenEnc` e `passwordHash`.
    - `createJob` crea il token pubblico.
    - `monitorUrl` può contenere credenziali (`user:pass@`).
  - Correzione: serializer espliciti (allowlist), la ricevuta via API forzata a `copie=laboratorio`, nessun token nelle risposte, `monitorUrl` con userinfo rifiutato.
- **A10. Ciclo di vita delle chiavi.**
  - Il reset della password dell'utente non revoca le sue chiavi (revoca solo le sessioni).
  - Se un utente viene declassato e poi ripromosso, le sue vecchie chiavi admin tornano attive.
  - Un admin che impersona un altro utente (`impersonatedBy`) potrebbe creare chiavi a nome suo: `getSessionUser` perde questa informazione.
  - La revoca e il kill switch non fermano gli invii già in coda.
  - Correzione:
    - Account di servizio dedicati e riautenticazione recente per gestire le chiavi.
    - Gestione chiavi vietata durante l'impersonificazione.
    - Revocando una chiave si annullano anche i suoi invii in coda; il worker della coda rispetta il kill switch.
    - Notifiche agli admin raggruppate, per evitare flood.

### Media

- **A11. AI e costi.** 100 generazioni al giorno, ciascuna fino a 8.000 token in uscita e 5 giri di tool, hanno un costo rilevante. `budgetState` dà solo un avviso. Serve un tetto rigido in token o euro per chiave e uno scope `ai` separato.
- **A12. Upload e download.**
  - 25 MB × 30 scritture al minuto fanno 750 MB al minuto di disco, senza quota giornaliera.
  - I limiti non sono allineati: gli allegati dei progetti hanno un massimo di 8 MB nel servizio (`attachments.ts:11,78`) ma il progetto dichiara 10 MB, e nginx si ferma a 10 MB contro i 25 MB proposti per i file.
  - Il download degli allegati email non ha un limite di dimensione.
  - Correzione: quote in byte al giorno, niente sovrascritture, controllo del tipo reale del file (magic bytes), limiti allineati.
- **A13. SSRF.** I controlli esistenti sono buoni (`checkSite`, `publicLookup`): vanno riusati così come sono, senza mai `allowPrivate`. L'API non deve accettare URL arbitrari da scaricare.
- **A14. Audit e log.**
  - Registrare ogni GET produce circa 31 milioni di righe in 180 giorni per una chiave a 120 richieste al minuto.
  - Correzione:
    - Aggregare le letture di metadati; registrare per intero mutazioni e letture di contenuti.
    - Leggere `X-Request-Id` dall'esterno solo se validato.
    - Proteggere l'export CSV dalla formula injection.
    - Ricavare dal server, non dal client, i metadati dell'audit.
- **A15. Enumerazione degli errori.**
  - `tasks.ts:68-75` distingue "non trovato" da "non puoi": va restituito 404 in entrambi i casi.
  - Le `UserError` sono generiche: serve una tassonomia tipizzata (NotFound, Stale→409/412, Closed→409) invece del confronto sui messaggi in italiano.
  - `createJob` lancia `Error` grezzi.
- **A16. Lock ottimistico.**
  - Usare un ETag forte con 412 se manca la corrispondenza e 428 se manca If-Match.
  - Il cliente non ha un campo `updatedAt`.
  - Il PATCH oggi passa dall'input completo e rischia di perdere aggiornamenti concorrenti.
- **A17. Errori di trasporto fuori contratto.** I 413 del proxy e di nginx sono in testo semplice o HTML, senza requestId né audit. Vanno documentati oppure uniformati.
- **A18. CSRF/CORS.** L'impostazione proposta (solo l'header Authorization, nessun CORS) è corretta. Non richiedere `Origin`. Le URL assolute vanno generate da `PUBLIC_BASE_URL` e mai dall'header Host.

### Bassa

- **A19. Conservazione delle chiavi.** L'HMAC con pepper va bene. Per un segreto casuale di 256 bit Argon2 o bcrypt non servono. Meglio un `API_KEY_PEPPER` indipendente e versionato: con un pepper derivato da `SECRETS_KEY`, una fuga di quella chiave compromette insieme le credenziali della posta e il pepper. Il prefisso `inkcrm_` è più distintivo di `ink_` per i secret scanner. Il confronto in tempo costante va comunque usato.
- **A20. Batch e cursori.** `mail:triage` in batch da 100 genera centinaia di operazioni IMAP: il costo va contato per ID. `getThread` carica 10 corpi da 32 KB: serve paginazione. L'elenco file della cartella non è paginato a livello di storage.

## B. Scelte di design diverse

1. Account di servizio dedicati, non chiavi su qualsiasi utente.
2. HMAC con un pepper indipendente e versionato.
3. Scope separati per metadati e contenuti, per contatti, dati economici e legali, per l'addestramento della posta e per la coda. Preset immutabili e minimi; quello di default è in sola lettura.
4. Prima REST, poi un server MCP come adattatore sottile, senza duplicare la logica.
5. Un livello di comandi applicativi con `Actor` esplicito, che sposta nei servizi le invarianti oggi presenti solo nelle server action.
6. Generazione AI (oggi in streaming SSE) come operazione asincrona, non forzata nel wrapper JSON.
7. In `createJob` il token resta creato subito nella v1, ma non viene mai esposto. Generarlo su richiesta richiederebbe una migrazione dedicata.
8. Le date senza ora (scadenze) restano date con fuso `Europe/Rome`, non mezzanotte UTC.
9. Header RateLimit IETF più `Retry-After`.

## C. Cosa manca

- Stato delle operazioni differite (`GET /operations/{id}`), per sapere se un invio è partito, è in coda o è stato annullato.
- Osservabilità: metriche per chiave, allarmi raggruppati, procedura per una chiave compromessa (revoca, annullamento della coda, audit).
- Rotazione: due chiavi in sovrapposizione e avviso di scadenza.
- OpenAPI generata da un manifest delle rotte, test generati dal manifest (ogni rotta: 401 senza chiave, 403 senza scope, 503 col kill switch, 413 col body troppo grande).
- Policy di versioning e deprecazione (header `Deprecation` e `Sunset`).

## D. Posizioni sulle domande aperte

1. **Utente:** account di servizio dedicato, obbligatorio.
2. **`mail:send`:** non nella v1. Solo bozze che una persona approva dalla UI.
3. **Restrizione dei destinatari:** sì, attiva di default, con allowlist verificata.
4. **`jobs:notify` e `files:share`:** rimandati, o almeno attraverso la coda differita con approvazione.
5. **MCP:** dopo la REST, come adattatore sottile.
6. **Nomi delle rotte:** in inglese.

## E. Rischi nel codice esistente

1. `manualStatusError` e la conferma per eliminare un dominio stanno solo nelle server action. Vanno spostati nel servizio o nel livello dei comandi.
2. `createJob` crea un token pubblico e invia notifiche. `changeStatus` con chiusura terminale elimina gli eventi. Il dominio avvia in background WHOIS e controlli.
3. Le condivisioni restituiscono l'URL e inviano subito le email. L'estensione accetta `null`, cioè "per sempre". L'elenco restituisce tutte le condivisioni.
4. `revalidatePath` funziona nei route handler. L'invalidazione va comunque fatta rotta per rotta.
5. Il rate limiter in memoria non regge l'overlap del reload PM2. Il meccanismo di idempotenza dell'intake non è riusabile.
6. `fireNotify` è fire-and-forget. Gli effetti esterni avvengono dopo il commit, quindi la risposta deve riportare l'esito dell'invio (`emailStatus`) e non può fare rollback.
7. L'inventario cita alcuni ticket superati da ricontrollare. Per esempio la condivisione con un massimo di 200 percorsi.
