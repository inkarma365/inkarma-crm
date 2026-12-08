# Fase F — correzioni dopo le review (Kimi K3.1 Pro + coordinatore)

Repo `/home/t3code/Desktop/projects/inkarma-crm`, branch `main`. Il modulo Assistenza è già committato
(f6ab0e3). Altre sessioni lavorano in parallelo su file Posta (`src/components/mail/compose/session.ts`,
`src/server/ai/auto-draft.ts`, `src/server/ai/triage.ts` e i loro test): **non toccarli**, non fare
`git stash`/`checkout`/`reset`/commit. Prima di tutto: `export PATH=$HOME/.local/node22/bin:$PATH`.

Leggi: `AGENTS.md`, `docs/assistenza/prompts/_comune.md`, `docs/assistenza/DESIGN.md` (il contratto),
le due review `docs/assistenza/reports/R-kimi.md` e `docs/assistenza/reports/R-opus.md`, poi i file che
possiedi. Gli identificativi qui sotto (K1…K14 = Kimi, O1…O5 = coordinatore) rimandano a quelle review.

Siete quattro agenti in parallelo (F1…F4). **Modifica solo i file che possiedi.** Se ti serve una modifica
in un file altrui, scrivila nel report («modifiche richieste») invece di farla. Ogni correzione ha un
**test di regressione** che fallirebbe senza la correzione. Alla fine: `npx tsc --noEmit` pulito per i
tuoi file, `npx eslint <tuoi file>`, `npx vitest run tests/unit/tickets-*.test.ts` + i test che tocchi,
tutti verdi (se un test fallisce per colpa di un altro agente F, dillo nel report). Report in
`docs/assistenza/reports/F<n>.md` (in italiano: cosa hai corretto e come, test aggiunti, esito, dubbi).

Regole del modulo che restano valide: nessun invio email al cliente senza approvazione umana; le notifiche
push dopo il commit; transazioni sincrone (`db.transaction`) per le scritture multiple; messaggi all'utente
in italiano; nessun dato reale nel repo pubblico.

---

## F1 — lato pubblico, anti-bot, file

Possiedi: `src/server/tickets/{public,antibot,uploads,emails,files}.ts`, `src/app/tickets/**`,
`src/components/tickets/public/**`, `tests/unit/tickets-{public,antibot,uploads,emails,files}*.test.ts`
(e nuovi test `tests/unit/tickets-*.test.ts` con prefisso `tickets-f1-` se preferisci).

- **K3** `public.ts` ~161/164, `uploads.ts` ~74: oggi `readUploads` legge fino a 8 MB in memoria prima di
  verificare la PoW. Dividi la verifica in due: (a) **prima** di leggere i file, la verifica «stateless»
  — firma HMAC, iat/exp, regola dei 3 s, bit, hash della soluzione — più honeypot e limiti per IP;
  (b) il consumo monouso (`ticket_pow_used`) resta **alla fine**, subito prima della creazione, così una
  sfida valida non si brucia per un errore di validazione. Limita anche i tentativi falliti di PoW per IP
  (bucket `ipBucket("powfail", ip)`, es. 20/ora → `TOO_MANY`). Stesso ordine nelle azioni del portale che
  accettano allegati, se ne leggono prima di controllare token e limiti.
- **O3** `antibot.ts` `verifyChallenge`: confronta `p.bits` con il livello **base** delle impostazioni
  (`POW_BITS[antiBot]`), non con quello aumentato dal carico (che vale solo per le nuove sfide emesse).
- **O4** limite delle email automatiche: bucket separati per tipo (`automail:conferma`,
  `automail:ricevuta`, `automail:altro` o simili, stessi limiti 3/h e 10/giorno ciascuno; il recupero
  link ha già il suo). Quando il limite delle **conferme** blocca l'invio della conferma di un nuovo
  ticket web, il modulo mostra un messaggio onesto: «Abbiamo già inviato diverse email a questo indirizzo:
  riprovi tra un'ora.» (l'invio silenzioso con finto successo resta solo per gli scarti anti-bot e i
  limiti per indirizzo del modulo stesso). `emails.ts` espone il tipo; la ricevuta via email chiamata dal
  worker (F2) continua a usare la stessa funzione pubblica di `emails.ts`, quindi mantieni la firma
  esportata compatibile (parametro opzionale o funzione per tipo, senza rompere i chiamanti).
- **K9** `files.ts` `moveTicketUploads` (~43): rendila atomica rispetto al disco — se uno spostamento
  fallisce, riporta indietro quelli già spostati e **lancia** l'errore (la firma resta
  `Promise<string[]>` con gli id spostati quando va tutto bene). In `public.ts` ~436 non ignorare più
  l'errore: se lo spostamento verso il nuovo ticket fallisce, registra l'errore e rimuovi i riferimenti
  agli allegati mancanti dal messaggio **oppure** lascia i file dove sono ma fai in modo che il ticket
  nuovo li serva (scegli la soluzione più semplice e coerente con la rotta allegati, documentala). F3 usa
  la nuova semantica in `staff.ts` (merge).
- Miglioramento piccolo: risposte «silenziose» (scarto anti-bot, limite per indirizzo) con tempi simili a
  quelle reali (nessuna differenza misurabile di molti ms: niente invio sincrono di email nel percorso
  che risponde, oppure un ritardo uniforme) — solo se è piccolo e sicuro.

## F2 — ingresso email, worker, colonna `isAutomated`, migrazione

Possiedi: `src/server/tickets/{intake,worker}.ts`, **additivo** in `src/server/mail/sync.ts` (+ se serve
`src/domain/mail/heuristics.ts`), `src/db/schema.ts` (solo le modifiche sotto), **una nuova migrazione**
generata con drizzle-kit (`npx drizzle-kit generate --name assistenza_correzioni`; non modificare la
migrazione `20261208123009_assistenza` già committata; controlla che l'SQL generato contenga solo le
modifiche sotto), `tests/unit/tickets-{intake,worker}.test.ts`, test della sync se ne tocchi la logica.

- **K4** persistere `isAutomated` su `mail_message` (nuova colonna `integer` boolean, default false):
  vera se `Auto-Submitted` ≠ `no`, `X-Autoreply`, `X-Autorespond`, `Precedence: auto_reply/bulk/junk/list`,
  `X-Auto-Response-Suppress` (leggi cosa la sync ha già: `src/server/mail/sync.ts` ~746/765 e
  `heuristics.ts`). Modifica additiva della sync, comportamento Posta invariato (test Posta verdi).
  L'intake ignora i messaggi `isAutomated` (motivo `automatico`) e non manda mai ricevute a questi.
- **Indice unico parziale** (per K14, usato da F4): `CREATE UNIQUE INDEX mail_draft_ticket_open_uq ON
  mail_draft(ticketId) WHERE ticketId IS NOT NULL AND status IN (<gli stati «aperti» della bozza>)` —
  leggi gli stati in `src/db/schema.ts`/`src/server/mail/drafts.ts` e scegli quelli che significano «bozza
  ancora modificabile» (bozza; non `programmata`/`in_invio`/`inviata`/`scartata`/`errore`, verifica cosa
  `openReplyDraft` considera «aperta» in `replies.ts`). In Drizzle: `uniqueIndex(...).on(t.ticketId).where(sql\`...\`)`.
  Controlla che i dati esistenti non possano violarlo (in produzione il modulo non è ancora in uso).
- **O1** `intake.ts` `participantsOf`: i partecipanti sono il richiedente + mittente/Cc dei soli messaggi
  **non** `foreignSender` del ticket. Il secondo messaggio di un estraneo resta `foreignSender=true`.
- **O5** niente ricevuta automatica (`skipAck`) quando `mail_message.auth` riporta `dmarc` o `spf` =
  `fail` (leggi il formato salvato dalla sync). Il ticket si crea comunque.
- **K11** blocchi: usa `isBlocked` di `antibot.ts` (sottodomini compresi) invece del confronto esatto.
- **K5** quando la prima risposta viene registrata, gli indicatori SLA della prima risposta non devono
  impedire quelli della risoluzione. F4 azzera `slaWarnedAt`/`slaBreachedAt` nel punto in cui imposta
  `firstResponseAt` (riconciliazione in `replies.ts`); tu, in `worker.ts` ~179, fai sì che la
  manutenzione calcoli avvisi/sforamenti sulla scadenza **attiva** (prima risposta se `firstResponseAt` è
  null, altrimenti risoluzione) e che funzioni anche con gli indicatori azzerati. Test: un ticket con
  avviso della prima risposta, poi risposta inviata, poi vicino alla scadenza della risoluzione → nuovo
  avviso.
- **K13** avvisi SLA una sola volta anche con due worker: `UPDATE … SET slaWarnedAt=? WHERE id=? AND
  slaWarnedAt IS NULL` (idem `slaBreachedAt`) e notifica solo con `changes === 1`.
- **K6 (parte worker)** la chiusura automatica (auto-resolve da `in_attesa_cliente`) non deve chiudere un
  ticket a cui lo staff non ha mai risposto (`firstResponseAt` null o nessun messaggio staff inviato).
- **K7** purge dei non confermati (~237): prima cancella la riga con condizione
  (`WHERE id=? AND status='da_confermare' AND createdAt < soglia`), poi, solo se `changes === 1`,
  cancella i file (`deleteTicketUploads`). Mai file cancellati di un ticket confermato nel frattempo.
- Ricevuta (`sendPendingNotices`): adegua la chiamata se F1 cambia la firma in modo compatibile (tipo
  «ricevuta»); se F1 non l'ha ancora fatto quando ci arrivi, non rompere nulla.

## F3 — scrivania staff, core, dominio (SLA, stati)

Possiedi: `src/server/tickets/{staff,core,staff-reply}.ts`, `src/domain/tickets/**`,
`src/app/(app)/assistenza/**`, `src/components/tickets/staff/**`, `tests/unit/tickets-{staff,core,sla,status,domain}*.test.ts`
(e gli altri test di dominio ticket esistenti).

- **K1 (critico)** `staff.ts` ~595/629 `mergeTickets` (e la versione bulk se c'è): unione permessa solo
  se `requesterEmail` (normalizzata, minuscolo) è uguale; altrimenti errore italiano chiaro («Si possono
  unire solo richieste dello stesso cliente (stesso indirizzo email)»). UI: nell'unione mostra un'anteprima
  (richiedente, oggetto, numero messaggi) e disabilita i ticket con indirizzo diverso.
- **K2** doppio opt-in: un ticket `da_confermare` non è apribile né modificabile dallo staff. Dettaglio
  → `notFound` (o pagina «In attesa di conferma del cliente» senza contenuto e senza azioni);
  `updateTicketFields`/note/merge/risposte/AI su `da_confermare` → errore. In `core.ts` ~456 il passaggio
  `da_confermare → nuovo` è possibile solo tramite `confirmTicket` (attore cliente), mai con `setStatus`
  dallo staff. Elenco: i `da_confermare` restano fuori da tutte le viste staff (verifica). Eccezione
  ammessa: lo spam/blocco dalla lista se esiste già una vista che li mostra — altrimenti niente.
- **K6 (parte SLA)** `src/domain/tickets/sla.ts` ~211 e `staff.ts` ~193: lo stato `in_attesa_cliente`
  mette in pausa **solo** la scadenza di risoluzione; quella della prima risposta continua a correre finché
  `firstResponseAt` è null. Aggiorna anche lo stato SLA mostrato in scrivania.
- **K10** `core.ts` ~487 `setPriority`: oggi ricalcola le scadenze da `createdAt` e perde lo
  spostamento dovuto alle pause già finite. Correzione: applica alle scadenze esistenti solo la differenza
  tra il budget della nuova priorità e quello della vecchia (in ore lavorative, con le funzioni di
  `sla.ts`), così le pause passate restano conteggiate; se il ticket è in pausa ora, coerente con lo
  sblocco. Test: pausa di N ore lavorative, ripresa, cambio priorità → la scadenza include ancora la pausa.
- **K12** `markSpam`/`notSpam` (~680/716) su un ticket con `mergedIntoId` → errore («Richiesta unita a
  T-n»), anche in bulk (salta con motivo).
- **K9 (parte merge)** con la nuova semantica di `moveTicketUploads` (F1: atomica, lancia se fallisce):
  sposta i file, poi fai la transazione DB; se la transazione fallisce riporta indietro i file; le bozze
  aperte del ticket sorgente si scartano **solo** dopo un'unione riuscita. Se F1 non ha ancora cambiato
  `files.ts` quando ci arrivi, scrivi il codice contro quella semantica (lanciare = fallito) e testalo
  con un mock.

## F4 — risposte dello staff, AI

Possiedi: `src/server/tickets/{replies,ai}.ts`, `src/server/ai/prompts/ticket-*.ts`, il ramo ticket di
`src/server/ai/fake-llm.ts`, **una sola modifica** in `src/server/settings.ts` (sotto),
`tests/unit/tickets-{replies,ai}.test.ts`.

- **O2** `replies.ts` ~166/224/254: i dati `ticket_reply:<draftId>` in `setting` restano per sempre dopo
  un invio riuscito. Correzione: la riconciliazione li cancella quando la bozza è `inviata`, `scartata`
  o comunque in uno stato finale; una pulizia (chiamata dalla riconciliazione, a costo basso) toglie le
  righe `ticket_reply:%` la cui bozza non esiste più o è finale. In `src/server/settings.ts` `readStored`
  (~97) leggi solo le chiavi di `DEFAULT_SETTINGS` (`inArray(setting.key, Object.keys(DEFAULT_SETTINGS))`)
  invece di tutta la tabella — stesso risultato, test impostazioni verdi.
- **K5 (parte risposte)** nel punto della riconciliazione che imposta `firstResponseAt` (~337), azzera
  `slaWarnedAt` e `slaBreachedAt` nella stessa scrittura (F2 adegua il worker).
- **K14** una sola bozza aperta per ticket anche con due richieste concorrenti: F2 aggiunge l'indice unico
  parziale `mail_draft_ticket_open_uq` su `mail_draft(ticketId)` per le bozze aperte. Tu: in
  `openReplyDraft` ricontrolla dentro la transazione e, se l'inserimento viola l'indice (errore SQLite
  `UNIQUE constraint failed`), rileggi e restituisci la bozza esistente. Il test può creare l'indice
  a mano nel db di test se la migrazione di F2 non è ancora presente, ma alla fine deve passare con la
  migrazione vera.
- **K8** `ai.ts` ~344/459 `generateTicketDraft` (bozza manuale): rispetta `budgetState` mensile come
  l'automatica — budget esaurito → errore italiano («Budget AI del mese esaurito») senza chiamare il
  modello. Rispetta anche `aiEnabled=false` della casella se non lo fa già.
- Miglioramento piccolo (Kimi): quando lo smistamento torna disponibile (`aiTriage` riattivato o
  casella con AI riattivata), rimetti in coda (`da_fare`) i ticket `saltato` con zero tentativi creati
  negli ultimi 7 giorni; e una bozza automatica fallita per errore temporaneo si può ritentare con backoff
  (max 3 tentativi; mai inviata, resta bozza: regola di ferro).
