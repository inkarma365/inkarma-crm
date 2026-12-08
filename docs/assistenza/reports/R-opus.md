# Review del coordinatore (Opus) — modulo Assistenza

1. [importante] src/server/tickets/intake.ts `participantsOf`: include il mittente di messaggi già collegati con
   foreignSender=true. Scenario: un estraneo scrive a supporto@ con «[T-1000]» nell'oggetto → collegato come
   mittente diverso (ok, nascosto nel portale). Il suo SECONDO messaggio: ora è «partecipante» → foreignSender=false
   → compare nel portale del cliente come scritto da «Lei» e cambia lo stato del ticket. Correzione: i partecipanti
   sono il richiedente + mittenti/Cc dei soli messaggi NON foreignSender (e i Cc dei messaggi del richiedente).
2. [importante] src/server/tickets/replies.ts `sendTicketReply` salva `ticket_reply:<draftId>` nella tabella `setting`
   e lo cancella solo con «Annulla». Dopo ogni invio riuscito la riga resta per sempre. `getSettings`
   (src/server/settings.ts:97) legge TUTTE le righe di `setting` a ogni chiamata (molto frequente) → crescita
   illimitata e rallentamento. Correzione: spostare il dato (stato precedente) in una colonna/tabella del ticket o
   in `ticket_event`, e comunque ripulire alla riconciliazione quando la bozza è `inviata`/`scartata`.
3. [minore] src/server/tickets/antibot.ts `verifyChallenge`: `p.bits < currentPowBits(db, now)` usa la soglia
   aumentata dal carico; se il carico supera 30/h mentre un cliente compila il modulo, la sua sfida (emessa a 17 bit)
   viene rifiutata. Correzione: confrontare con il livello base delle impostazioni (`POW_BITS[antiBot]`), non con
   quello di carico.
4. [minore→importante UX] Limite email automatiche condiviso (3/h per indirizzo) tra conferme e ricevute: un cliente
   reale che apre 2 richieste in un'ora (conferma+ricevuta+conferma) ha la terza conferma bloccata e riceve il finto
   «successo» senza email. Correzione: bucket separati per conferme e ricevute; se il limite delle conferme è
   raggiunto mostrare un messaggio onesto («Abbiamo già inviato diverse email a questo indirizzo: riprovi tra un'ora»).
5. [minore] Ricevuta automatica ai ticket via email anche se SPF/DKIM/DMARC del messaggio falliscono (mittente
   falsificato → backscatter). Correzione: `skipAck` quando `mail_message.auth` riporta dmarc o spf `fail`.
