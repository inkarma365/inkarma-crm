# Review di Kimi K3.1 Pro — modulo Assistenza

## 1. Difetti

### Critico

1. **L’unione di ticket con richiedenti diversi espone una conversazione al cliente sbagliato**
   - **Dove:** [src/server/tickets/staff.ts:595](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:595), [src/server/tickets/staff.ts:629](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:629), [src/server/tickets/public.ts:314](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/public.ts:314).
   - **Scenario:** lo staff unisce il ticket di `alice@example.com` a quello di `bob@example.com`, operazione attualmente consentita. Tutti i messaggi di Alice vengono spostati nel ticket di Bob conservando `foreignSender=false`; Bob apre il proprio portale e legge la conversazione di Alice, comprese eventuali risposte dello staff già inviate.
   - **Correzione:** limitare l’unione a ticket con lo stesso `requesterEmail`. Se le unioni tra richiedenti diversi sono indispensabili, serve una visibilità per singolo messaggio: il solo flag `foreignSender` non basta nemmeno per le risposte dello staff.

### Importanti

2. **Gli operatori possono leggere e attivare ticket “Da confermare”, aggirando il doppio opt-in**
   - **Dove:** [src/server/tickets/staff.ts:397](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:397), [src/server/tickets/staff.ts:484](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:484), [src/server/tickets/core.ts:456](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/core.ts:456).
   - **Scenario:** un operatore con accesso alla casella, ma non amministratore, apre direttamente `/assistenza/T-1001` indovinando il codice sequenziale. Il dettaglio non applica la restrizione della vista amministratore e mostra corpo, allegati e token del portale; chiamando `updateTicketAction` con `status:"nuovo"` può inoltre confermare il ticket senza il cliente.
   - **Correzione:** negare agli operatori dettaglio e mutazioni dei ticket `da_confermare`. La transizione a `nuovo` dovrebbe passare soltanto dal flusso di conferma del cliente, senza scorciatoie tramite `spam → nuovo`.

3. **Una richiesta con PoW non valida può comunque costringere il server a caricare 8 MB in memoria, senza consumare alcun limite**
   - **Dove:** [src/server/tickets/public.ts:161](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/public.ts:161), [src/server/tickets/public.ts:164](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/public.ts:164), [src/server/tickets/uploads.ts:74](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/uploads.ts:74).
   - **Scenario:** un client anonimo invia ripetutamente tre allegati validi per complessivi 8 MB e una sfida inventata. `readUploads` esegue `arrayBuffer()` e alloca i `Buffer` prima di `verifyChallenge`; la sfida fallisce prima dei rate limit IP e prima della contabilizzazione del carico. Richieste parallele possono quindi saturare la memoria e far riavviare pm2 pur senza superare alcun controllo antibot.
   - **Correzione:** verificare firma, tempi, difficoltà e hash della PoW prima di leggere i contenuti dei file, rimandando solo l’inserimento mono uso alla fine della validazione. Aggiungere anche un limite sui tentativi falliti prima dell’elaborazione degli allegati.

4. **`Auto-Submitted` viene letto dalla sincronizzazione ma scartato: autoresponder e bot possono creare ticket e ricevere risposte automatiche**
   - **Dove:** [src/server/mail/sync.ts:746](/home/t3code/Desktop/projects/inkarma-crm/src/server/mail/sync.ts:746), [src/server/mail/sync.ts:765](/home/t3code/Desktop/projects/inkarma-crm/src/server/mail/sync.ts:765), [src/server/tickets/intake.ts:54](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/intake.ts:54).
   - **Scenario:** arriva un messaggio con `Auto-Submitted: auto-replied`, mittente `ufficio@example.com`, `isBulk=false`, categoria assente e punteggio spam basso. `heuristicSignals` riconosce `isAutomated`, ma quel valore non viene salvato; l’intake crea quindi un ticket e spedisce la ricevuta. Un risponditore che non conserva tag e riferimenti può ripetere il ciclo fino ai limiti orari/giornalieri.
   - **Correzione:** persistere `isAutomated` su `mail_message` e rifiutare questi messaggi prima di creare ticket o inviare ricevute. Aggiungere un test con un autoresponder da indirizzo non riconoscibile come `no-reply`.

5. **Dopo la prima risposta, gli avvisi SLA della risoluzione possono non partire mai**
   - **Dove:** [src/server/tickets/replies.ts:337](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/replies.ts:337), [src/server/tickets/worker.ts:179](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/worker.ts:179).
   - **Scenario:** il ticket raggiunge “a rischio” o “scaduto” per la prima risposta e vengono impostati `slaWarnedAt`/`slaBreachedAt`. Quando la risposta viene effettivamente spedita, la riconciliazione imposta `firstResponseAt` ma non azzera quei campi; alla scadenza della risoluzione il worker li trova ancora valorizzati e sopprime avviso ed evento.
   - **Correzione:** quando `firstResponseAt` passa da nullo a valorizzato, azzerare i marcatori della scadenza precedente. Idealmente i marcatori dovrebbero essere distinti per tipo di deadline.

6. **Lo stato “In attesa del cliente” sospende anche lo SLA di prima risposta**
   - **Dove:** [src/domain/tickets/sla.ts:211](/home/t3code/Desktop/projects/inkarma-crm/src/domain/tickets/sla.ts:211), [src/server/tickets/staff.ts:193](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:193).
   - **Scenario:** su un ticket nuovo, senza alcuna risposta, lo staff imposta manualmente `in_attesa_cliente`. `slaInfo` restituisce sempre `in_pausa`, quindi la prima risposta non va più a rischio né in ritardo; dopo `autoResolveDays` il ticket può persino essere risolto automaticamente senza che il cliente abbia mai ricevuto una risposta.
   - **Correzione:** se `firstResponseAt` è nullo, continuare a calcolare e segnalare la deadline di prima risposta; solo la risoluzione deve andare in pausa. In alternativa, vietare l’ingresso manuale in attesa prima della prima risposta.

7. **La pulizia dei non confermati può cancellare gli allegati di un ticket appena confermato**
   - **Dove:** [src/server/tickets/worker.ts:237](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/worker.ts:237).
   - **Scenario:** il worker seleziona un ticket `da_confermare`; prima che termini `deleteTicketUploads`, il cliente lo conferma. La cartella viene comunque eliminata, mentre il successivo `DELETE ... WHERE status='da_confermare'` non cancella più la riga: resta così un ticket attivo con metadati di allegati inesistenti.
   - **Correzione:** eliminare prima la riga con predicato sullo stato e controllare `changes`; cancellare i file soltanto se la riga è stata effettivamente eliminata.

8. **Le bozze AI richieste manualmente ignorano il budget mensile**
   - **Dove:** [src/server/tickets/ai.ts:344](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/ai.ts:344), [src/server/tickets/ai.ts:459](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/ai.ts:459).
   - **Scenario:** con spesa mensile maggiore o uguale a `monthlyBudgetUsd`, lo smistamento e la bozza automatica si fermano, ma “Bozza AI” nel composer chiama comunque `runDraftModel` e registra nuovi costi a ogni clic.
   - **Correzione:** applicare `budgetState` anche a `generateTicketDraft`/`writeTicketDraft` prima di aprire o reclamare la bozza, restituendo l’errore di budget senza chiamare il modello.

9. **Lo spostamento degli allegati non è atomico e alcuni errori vengono ignorati, lasciando file irraggiungibili**
   - **Dove:** [src/server/tickets/files.ts:43](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/files.ts:43), [src/server/tickets/staff.ts:616](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:616), [src/server/tickets/public.ts:436](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/public.ts:436).
   - **Scenario A:** durante un’unione il primo file viene spostato e il secondo produce `EACCES` o `ENOSPC`; la funzione lancia senza ripristinare il primo e il `try/catch` di `mergeTickets` non è ancora entrato in esecuzione. Le bozze aperte sono già state scartate.
   - **Scenario B:** una risposta a un ticket chiuso crea il nuovo ticket, ma lo spostamento dei file fallisce; l’errore viene solo loggato e il cliente riceve un successo, mentre il nuovo ticket contiene metadati che puntano a file rimasti nella cartella del vecchio.
   - **Correzione:** ripristinare dentro `moveTicketUploads` tutti gli spostamenti già effettuati quando uno fallisce e non ignorare l’errore nel flusso pubblico. Scartare le bozze soltanto dopo che unione e spostamento sono riusciti.

10. **Cambiare priorità dopo una pausa conclusa cancella l’effetto della pausa sullo SLA**
    - **Dove:** [src/server/tickets/core.ts:487](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/core.ts:487), [src/domain/tickets/status.ts:142](/home/t3code/Desktop/projects/inkarma-crm/src/domain/tickets/status.ts:142).
    - **Scenario:** un ticket resta in attesa per nove ore lavorative, riprende e la deadline viene correttamente posticipata. Lo staff cambia poi priorità: `setPriority` ricalcola la risoluzione da `confirmedAt`/`createdAt`, ma `waitingSince` è ormai nullo; le nove ore già trascorse vengono perse e la nuova deadline risulta anticipata.
    - **Correzione:** conservare il totale delle pause già accumulate e includerlo nel ricalcolo, oppure ricalcolare dalla deadline corrente applicando soltanto la differenza fra vecchio e nuovo budget SLA.

### Minori

11. **Il blocco di un dominio è aggirabile dai sottodomini nell’ingresso email**
    - **Dove:** [src/server/tickets/intake.ts:42](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/intake.ts:42).
    - **Scenario:** dopo aver bloccato `spam.example`, una mail da `x@mail.spam.example` viene accettata perché l’intake confronta solo il dominio esatto. Il modulo web usa invece anche i domini genitori, quindi le due protezioni non coincidono.
    - **Correzione:** riutilizzare nell’intake la stessa `isBlocked` del modulo pubblico.

12. **Spam e “non spam” possono lasciare un ticket unito in uno stato attivo incoerente**
    - **Dove:** [src/server/tickets/staff.ts:680](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:680), [src/server/tickets/staff.ts:716](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/staff.ts:716).
    - **Scenario:** su una sorgente già unita, `markSpam` porta `chiuso → spam`; `notSpam` porta poi `spam → nuovo` senza rimuovere `mergedIntoId`. Il ticket risulta attivo ma resta escluso dalle code e non è modificabile.
    - **Correzione:** rifiutare entrambe le operazioni su ticket con `mergedIntoId`, oppure ripristinare sempre `chiuso` per una sorgente unita.

13. **Due worker possono inviare due volte lo stesso avviso SLA**
    - **Dove:** [src/server/tickets/worker.ts:179](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/worker.ts:179).
    - **Scenario:** durante un `pm2 reload`, entrambi i processi leggono lo stesso ticket con `slaWarnedAt` nullo. Entrambi aggiornano senza un predicato sul valore precedente, registrano l’evento e inviano la push.
    - **Correzione:** aggiornare con `WHERE slaWarnedAt IS NULL` o `slaBreachedAt IS NULL` e inviare evento/notifica soltanto quando `changes=1`, nella stessa transazione del reclamo.

14. **Il vincolo “una sola bozza aperta per ticket” non vale sotto concorrenza**
    - **Dove:** [src/server/tickets/replies.ts:123](/home/t3code/Desktop/projects/inkarma-crm/src/server/tickets/replies.ts:123), [drizzle/20261208123009_assistenza/migration.sql:128](/home/t3code/Desktop/projects/inkarma-crm/drizzle/20261208123009_assistenza/migration.sql:128).
    - **Scenario:** due operatori, oppure un operatore e la bozza automatica, chiamano contemporaneamente `openReplyDraft` quando non esiste una bozza. Entrambi non la trovano e ne creano una ciascuno; l’indice su `ticketId` non è unico e possono essere approvate due risposte differenti.
    - **Correzione:** aggiungere un indice unico parziale su `mail_draft(ticketId)` per gli stati aperti, ricontrollare dentro la transazione e gestire il conflitto restituendo la bozza esistente.

## 2. Miglioramenti consigliati

| Miglioramento | Beneficio atteso | Costo |
|---|---|---|
| **Aggiungere test regressivi mirati per unione cross-requester, accesso diretto ai non confermati, doppia deadline SLA, pausa seguita da cambio priorità e purge durante la conferma.** | Copre esattamente i confini oggi non verificati e impedisce che questi difetti rientrino durante le correzioni. | Piccolo |
| **Introdurre una outbox persistente per conferme, ricevute e avvisi di risoluzione, con Message-ID stabile e versione dello stato del ticket.** | Evita invii obsoleti dopo riaperture, riduce i duplicati quando SMTP accetta ma la risposta di rete fallisce e rende i tentativi osservabili. | Grande |
| **Usare `mail_message.auth` per evidenziare o mettere in quarantena messaggi con DMARC/SPF/DKIM falliti, soprattutto quando il mittente coincide con il richiedente.** | Riduce il rischio che un tag `[T-n]` spoofato inserisca contenuti attendibili nel portale o induca lo staff a rispondere a un impostore. | Medio |
| **Uniformare i tempi delle risposte silenziose del modulo pubblico, ad esempio con conferme accodate e una piccola attesa comune.** | Oggi un esito senza SMTP è misurabilmente più veloce di uno con invio reale; la differenza rivela stati come indirizzo bloccato, tre ticket in attesa o quota raggiunta. | Medio |
| **Aggiungere un controllo di avvio sulla configurazione IP quando l’assistenza pubblica è attiva e un limite globale sui tentativi con IP sconosciuto.** | Evita che `TRUSTED_PROXY_HOPS=0` o un proxy mal configurato disattivi silenziosamente buona parte dei limiti per IP. | Piccolo |
| **Creare una pulizia periodica degli upload orfani e una prenotazione atomica della quota disco.** | Recupera file lasciati da crash tra filesystem e DB e impedisce che richieste concorrenti superino la quota di 500 MB. | Medio |
| **Esporre metriche operative per backlog intake, claim scaduti, avvisi email rinunciati, errori AI e vecchiaia dell’ultimo giro del worker.** | Permette di accorgersi rapidamente di ticket non importati, ricevute mai arrivate o worker fermo senza interrogare manualmente il DB. | Medio |
| **Alla riattivazione di `aiTriage`, rimettere in coda anche i ticket `saltato` con zero tentativi; dopo un errore temporaneo della bozza automatica, consentire un nuovo tentativo con backoff.** | Oggi i ticket creati mentre lo smistamento è disattivato non vengono recuperati e una sola chiamata fallita impedisce per sempre la bozza automatica. | Piccolo |
| **Mostrare nell’unione un’anteprima con richiedente, oggetto e numero di messaggi/allegati; se gli indirizzi differiscono, bloccare di default.** | Riduce le unioni accidentali e rende visibile allo staff il rischio di mescolare conversazioni e destinatari. | Piccolo |
| **Definire una retention esplicita per ticket chiusi, token e allegati, oltre alla riduzione del portale dopo 180 giorni.** | Limita la conservazione indefinita di dati personali e riduce il valore dei link storici eventualmente divulgati. | Medio |