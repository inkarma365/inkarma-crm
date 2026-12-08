# Revisione finale del modulo Assistenza (dopo F1–F4)

**Verdetto:** non ho trovato difetti critici né importanti. Le correzioni reggono quasi tutte. Restano 9 difetti minori, tutti verificati sul codice. Cinque li ho riprodotti con un test usa e getta: 1, 2, 3, 6 e 8.

**Controlli eseguiti:**
- `vitest run tests/unit/tickets-*.test.ts`: 19 file, 381 test, tutti verdi.
- `tsc --noEmit`: nessun errore.
- `eslint` sul modulo: 0 errori, 4 avvisi già presenti.
- Nessun file del progetto modificato. Il test di prova è in `/tmp/claude-1072/-home-t3code-Desktop-projects-inkarma-crm/92908893-933e-40af-8b1c-1870ebba8ec2/scratchpad/t/review.test.ts`.

## 0. Stato di K1–K14 e O1–O5

- **K1** risolto: `staff.ts:648` e ricontrollo nella transazione a `staff.ts:669-671`. Test: `tickets-staff.test.ts:380`.
- **K2** parziale: dettaglio e modifiche chiusi (`staff.ts:402`, `staff.ts:478`, `core.ts:465`). Test: `tickets-staff.test.ts:462`, `tickets-core.test.ts:415`. Restano due scappatoie, vedi difetti 5 e 7.
- **K3** parziale: controllo senza scritture prima dei file a `public.ts:170-176`. Test: `tickets-f1-hardening.test.ts:43`. Ma una sfida già spesa si può riusare, vedi difetto 1.
- **K4** risolto: `intake.ts:50`, `sync.ts:796`. Test: `tickets-intake.test.ts:241` e `:249`, `tickets-f2-schema.test.ts:21`.
- **K5** risolto: `replies.ts:388` e `worker.ts:208`. Test: `tickets-worker.test.ts:52`, `tickets-replies.test.ts:232`.
- **K6** risolto: `sla.ts:238`, `worker.ts:255`, `staff.ts:193`. Test: `tickets-sla.test.ts:183`, `tickets-worker.test.ts:124`. Ha però introdotto il difetto 2.
- **K7** risolto: `worker.ts:285`. Test: `tickets-worker.test.ts:156`.
- **K8** risolto: `ai.ts:355`. Test: `tickets-ai.test.ts:294`.
- **K9** risolto: `files.ts:52-67`, `staff.ts:660-697`, `public.ts:459-470`. Test: `tickets-staff.test.ts:395` e il test di ripristino in f1-hardening. Il ramo di `customerReply` resta senza test.
- **K10** risolto: `sla.ts:163-177`, `core.ts:514`. Test: `tickets-core.test.ts:448`, `tickets-sla.test.ts:191`.
- **K11** risolto: `intake.ts:49`. Test: `tickets-intake.test.ts:257`.
- **K12** risolto: `staff.ts:751` e `staff.ts:785`. Test: `tickets-staff.test.ts:490`.
- **K13** risolto: `worker.ts:183-192`, `worker.ts:211` e `:216`. Test: `tickets-worker.test.ts:72` (fallirebbe senza la correzione).
- **K14** risolto: indice unico, ricontrollo a `replies.ts:169`, cattura a `replies.ts:143-158`. Test: `tickets-replies.test.ts:180`.
- **O1** risolto: `intake.ts:73`. Test: `tickets-intake.test.ts:266`.
- **O2** risolto: `replies.ts:332` e `:391`, `settings.ts:97`. Test: `tickets-replies.test.ts:232`. Il filtro di `settings.ts` non ha un test dedicato.
- **O3** risolto: `antibot.ts:256`. Test: il caso O3 in `tickets-f1-hardening.test.ts`.
- **O4** risolto: `antibot.ts:133`, `emails.ts:95`, `public.ts:240`. Test: `tickets-f1-hardening.test.ts:105`, `:114`, `:124`. Vedi difetto 4 per il `refresh` mancante.
- **O5** risolto alla lettera: `intake.ts:216`. Test: `tickets-intake.test.ts:276`. È troppo severo con SPF, vedi difetto 3.

## 1. Difetti

### Critici
Nessuno.

### Importanti
Nessuno.

### Minori

1. **Una sfida antispam già spesa viene ancora accettata fino al passo finale.**
   - **Cosa:** il riuso di una sfida già spesa fa leggere gli allegati e rivela quali indirizzi vengono scartati in silenzio.
   - **Dove:** `public.ts:171`, poi `:186-198`; il consumo avviene solo a `:201`.
   - **Perché fallisce:** `verifyChallengeStateless` non guarda `ticket_pow_used`, e gli scarti silenziosi rispondono prima del consumo. Così una sfida già usata supera la verifica, fa leggere fino a 8 MB e fa la verifica DNS.
     - Se l'indirizzo è bloccato, ha 3 richieste in attesa o ha superato 5 invii al giorno, la risposta è `ok:true`. Altrimenti è «verifica antispam non riuscita».
     - È un oracolo gratuito per 2 ore (`POW_TTL_MS`), limitato solo dai limiti per IP. Senza IP noto non ha limiti: 15 riusi su 15 riusciti nella prova.
     - Una sola prova di lavoro basta a molti IP diversi.
   - **Correzione:** nella fase senza scritture controllare anche l'esistenza in `ticket_pow_used` (solo lettura). Consumare la sfida dopo il controllo DNS e prima degli scarti silenziosi, così scarto e creazione consumano allo stesso modo.

2. **Il ritardo sulla prima risposta può essere segnalato due volte.**
   - **Dove:** `status.ts:143-147`, insieme alla nuova `sla.ts:238`.
   - **Perché fallisce:** uscendo da `in_attesa_cliente` viene spostata la scadenza di risoluzione e azzerati `slaWarnedAt`/`slaBreachedAt`. Ma la prima risposta ora corre anche durante l'attesa.
     - Scenario riprodotto: un ticket senza risposta viene messo in attesa, il lavoro di controllo manda «a rischio», poi il cliente scrive.
     - Al passaggio successivo arriva un secondo «a rischio» per la stessa scadenza: 2 eventi `sla_avviso` e 2 notifiche push.
   - **Correzione:** in `transitionPatch` azzerare gli indicatori solo se `firstResponseAt` è valorizzato. Meglio ancora: indicatori separati per tipo di scadenza (vedi miglioramento 2).

3. **`skipAck` scatta anche con SPF fallito e DMARC superato.**
   - **Dove:** `intake.ts:216`.
   - **Scenario:** un cliente scrive tramite un inoltro o un servizio terzo firmato DKIM. Il risultato è `spf=fail dkim=pass dmarc=pass`: il mittente è autenticato, ma non riceve la ricevuta.
   - **Correzione:** usare la regola già presente in `heuristics.ts:94-96` (`authFailed`), dove DMARC superato prevale. Va esposta o salvata.

4. **Il messaggio onesto sul limite delle conferme non chiede di rinnovare la sfida.**
   - **Cosa:** dopo il messaggio sul limite delle conferme il modulo tiene una sfida già consumata.
   - **Dove:** `public.ts:240`. La sfida è già stata consumata a `:201`.
   - **Scenario riprodotto:** il cliente corregge l'indirizzo e reinvia. Riceve «La verifica antispam non è riuscita…» e il tentativo conta tra i falliti del suo IP.
   - **Correzione:** aggiungere `refresh: true`.
   - **Fughe di informazioni:** il messaggio in sé non rivela nulla di utile. Indirizzi bloccati, automatici o caselle del CRM restano silenziosi, e il controllo «3 in attesa» viene prima.
   - **Nota:** con i bucket separati il tetto di email automatiche verso un terzo passa da 3/h a 3/h per tipo. Vedi miglioramento 6.

5. **Un operatore può ancora leggere e attivare una richiesta mai confermata, se un amministratore l'ha segnata come spam.**
   - **Dove:** `staff.ts:402` blocca solo `da_confermare`. `[code]/page.tsx:57` espone il link del portale (copiabile da `side-panel.tsx:66`). `staff.ts:785` (`notSpam`) non controlla il ruolo.
   - **Scenario:** l'amministratore segna come spam T-n, una richiesta web mai confermata.
     - L'operatore la apre dalla vista Spam e ne legge corpo, allegati e link del portale.
     - Clicca «Non spam» e la richiesta torna `da_confermare`.
     - Apre il link e preme «Confermo»: `public.ts:408` la conferma senza il cliente.
   - **Correzione:** trattare `channel=web && !confirmedAt` come `da_confermare` in `getTicketDetail`, nel link al portale e in `notSpam` per chi non è amministratore.

6. **L'unione va in errore sull'indice `mail_draft_ticket_open_uq`.**
   - **Dove:** `staff.ts:673`.
   - **Perché fallisce:** `SENT_DRAFTS` comprende `programmata` e `in_invio`, che per l'indice sono stati «aperti».
   - **Scenario riprodotto:** la sorgente ha una risposta nella finestra di annullamento o programmata. La destinazione ha la bozza AI automatica `da_approvare`, caso frequente.
     - Risultato: `DrizzleQueryError: UNIQUE constraint failed: mail_draft.ticketId`. L'utente vede un errore generico.
     - Il rollback dei file funziona, quindi non si perdono dati.
   - **Altri percorsi verificati senza conflitto:** annulla, riprova, errore e lavoro di invio della Posta, la bozza AI automatica e la cattura di F4. Restano tutti dentro gli stati aperti o passano da `openReplyDraft`.
   - **Correzione:** prima della transazione rifiutare con un `UserError` chiaro («attendi l'invio della risposta»), oppure scartare la bozza aperta della destinazione.

7. **`mergePreview` non controlla la sorgente.**
   - **Dove:** `staff.ts:614`.
   - **Scenario:** un operatore chiama `mergePreviewAction("T-1001", "T-1002")` con T-1001 non confermato. Riceve una risposta invece di «Richiesta non trovata», quindi scopre che esiste. Con `sameRequester` scopre anche se l'indirizzo del richiedente coincide con quello di un ticket noto.
   - **Correzione:** `assertConfirmed(source)` e controllo di `mergedIntoId` anche sulla sorgente.

8. **«Non spam» su una richiesta web non confermata più vecchia di 48 ore la fa cancellare.**
   - **Dove:** `core.ts:468-472` insieme a `worker.ts:281-291`.
   - **Scenario:** l'amministratore annulla uno spam di 3 giorni prima. La richiesta torna `da_confermare` e la pulizia la cancella, allegati compresi, entro 5 minuti e senza avviso.
   - **Correzione:** rifiutare «Non spam» oltre `UNCONFIRMED_HOURS`, oppure avvisare l'amministratore.

9. **La transazione dell'unione ricontrolla solo l'email** (problema già presente, reso più visibile da K9).
   - **Dove:** `staff.ts:669-671`.
   - **Scenario:** due operatori uniscono S a T1 e S a T2 nello stesso momento. Durante lo spostamento dei file nessuno dei due vede l'unione dell'altro.
     - Il secondo trova i file già spostati (ENOENT, saltati) e poi scrive `S.mergedIntoId = T2`.
     - Risultato: i messaggi stanno in T1, ma S rimanda a T2.
     - Allo stesso modo una destinazione diventata spam, chiusa o unita nel frattempo non viene ricontrollata, e si crea una catena.
   - **Correzione:** nella transazione ripetere tutti i controlli iniziali su `s` e `t`.

### Esito dei controlli richiesti in più
- **Verifica antispam divisa:** due invii contemporanei con la stessa sfida vanno bene. L'inserimento in `ticket_pow_used` è atomico, chi perde riceve «già usata» con `refresh`. Il riuso tra i due passi è il difetto 1.
- **`moveTicketUploads`:** il ripristino è corretto e l'ordine «file, poi DB, poi ripristino» funziona. Nessun nuovo problema oltre al difetto 9.
- **Righe in `setting`:** non crescono senza limite.
  - `ticket_reply:*` è al massimo una per bozza aperta, cioè una per ticket grazie all'indice, ed è tolta a `replies.ts:332` e `:391`.
  - `ticket_autodraft:*` è al massimo una per ticket, tolta a successo, rinuncia o salto (`ai.ts:516`, `:529`, `:553`).
  - `getSettings` non le legge più.
- **`isAutomated` nella sincronizzazione:** corretto.
- **Partecipanti nell'ingresso email:** corretti.
- **SLA:** la differenza calcolata da `setPriority`, `takeMark` (scrittura condizionale) e la risoluzione automatica sono corrette, a parte il difetto 2.

## 2. Miglioramenti consigliati

1. **Consumare la sfida prima degli scarti silenziosi e verificare `ticket_pow_used` in sola lettura** nella fase senza scritture. Chiude il difetto 1. Costo piccolo.
2. **Indicatori SLA separati per tipo di scadenza** (`firstWarnedAt`/`firstBreachedAt` e quelli di risoluzione), al posto della regola `activeMark` e degli azzeramenti sparsi. Elimina i doppioni e gli azzeramenti sbagliati. Costo medio, serve una migrazione.
3. **Usare `X-Auto-Response-Suppress` solo per non mandare la ricevuta, non per ignorare il messaggio** (`heuristics.ts:83`, `intake.ts:50`). È una richiesta del mittente («non rispondermi in automatico»), non la prova che il messaggio sia automatico. Oggi un messaggio umano da strumenti che la aggiungono viene scartato senza avviso. Costo piccolo.
4. **Limitare `retryAutoDrafts`** (`ai.ts:542`) a un numero fisso di tentativi per giro, oppure eseguirli in parallelo. Oggi sono in serie e senza tetto, fino a 60 s ciascuno, e durante un blocco del fornitore AI fermano anche ingresso email e invio delle ricevute. Costo piccolo.
5. **Un tetto complessivo di email automatiche per indirizzo** (es. 6/h, 15 al giorno) oltre ai bucket per tipo. Mantiene il beneficio di O4 senza triplicare l'abuso verso terzi. Costo piccolo.
6. **Nascondere il link del portale e il dettaglio delle richieste web mai confermate** anche quando sono spam. Chiude il difetto 5. Costo piccolo.
7. **Rendere il conflitto sull'indice un `UserError`** in ogni scrittura che sposta bozze (unione), con un test dedicato. Chiude il difetto 6. Costo piccolo.
8. **Test per il ramo di errore di spostamento in `customerReply`** (simulando `moveTicketUploads`) e per il filtro di `readStored`. Copre due correzioni oggi senza test. Costo piccolo.
9. **Nell'unione, ricontrollare tutto nella transazione e registrare gli allegati arrivati sulla sorgente durante l'unione.** Copre il difetto 9 e la finestra in cui una risposta del cliente salva file nella vecchia cartella. Costo medio.

nessun altro problema trovato
