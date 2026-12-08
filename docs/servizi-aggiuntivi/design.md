# Servizi aggiuntivi, pagamenti, solleciti e registro email — progetto

Stato: approvato dal titolare il 2026-12-08 (scelte: metodo + registro pagamenti; avvisi per servizio + sollecito; registro delle sole email automatiche del CRM, Posta esclusa).

## 0. Principio
Non si crea un nuovo concetto: un «servizio aggiuntivo» È un `service` (tabella esistente) con un genitore. Si riusano `listRenewals`, il worker dei promemoria (`renewal-reminders.ts`, ogni 15 min da `monitor-worker.ts`), `renewal_log`, `billing-period.ts`, `money.ts` (centesimi interi). Il registro email è una tabella nuova alimentata da un decoratore attorno a `Mailer.send`, unico punto di passaggio delle email transazionali.

## 1. Modello dati (una sola migrazione: `servizi_aggiuntivi`)

### 1.1 `service` — colonne nuove
- `parentServiceId` text? FK → `service.id` ON DELETE SET NULL — servizio principale. Un solo livello: il genitore non può avere a sua volta un genitore; stesso cliente (validazione server, come per `domainId`). Un servizio con figli non può diventare figlio.
- `paymentMethod` text? enum `bonifico|carta|sdd|paypal|contanti|altro` — null = «non indicato». Etichette in `src/domain/payment.ts`: Bonifico, Carta, Addebito SEPA (SDD), PayPal, Contanti, Altro.
- `reminderDays` text JSON? `number[]` — giorni di preavviso propri del servizio (es. `[60,30,7]`), interi 0–365, 1–5 valori distinti, ordinati desc. null = usa quelli globali (`settings.renewals.leadDays` con la regola dei periodi brevi). Se impostato si usa così com'è, senza `shortPeriodLeadDays`.
- `renewalAnchorDay` integer? 1–31 — giorno del mese dei rinnovi, scritto dal server quando `nextRenewalAt` è scelta a mano (vedi §7).
- indice `service_parent_idx` su `parentServiceId`.
Cessazione: cessare un principale NON cessa i figli automaticamente; la UI lo propone («Cessare anche i 2 servizi aggiuntivi?»), azione server con flag `withChildren`. Eliminare un principale: i figli restano (FK set null) — la UI avvisa.

### 1.2 `renewal_log` — diventa il registro rinnovi e pagamenti
- `paymentStatus` text? enum `pagato|da_incassare` — null = riga storica (precedente a questa funzione): mai mostrata come «da incassare».
- `paymentMethod` text? stesso enum.
- `paidAt` text? `YYYY-MM-DD` — valorizzato solo se `pagato`.
- `paidById` text? — chi ha segnato il pagamento.
- `paymentNote` text? max 500 — es. n. fattura, riferimento bonifico.
- indice `renewal_log_payment_idx` su `paymentStatus`.

### 1.3 `email_log` — nuova
- `id` text PK
- `kind` text enum `stato_progetto|preventivo|firma|scheda_progetto|rinnovo|sollecito|condivisione_file|notifica_team|prova|reinvio|altro`
- `to` text (destinatari separati da virgola), `bcc` text?
- `subject` text, `text` text? (troncato a 50k), `html` text? (troncato a 200k; se troncato non reinviabile); entrambi svuotati dopo 90 giorni
- `attachments` text JSON? `{filename,size}[]` — solo metadati, mai il contenuto
- `status` text enum `in_invio|inviata|errore|sconosciuto` — `sconosciuto` = invio interrotto (processo caduto tra SMTP e DB): mai «inviata»
- `transport` text enum `smtp|outbox` — `outbox` = sviluppo/test, la UI lo mostra come «non inviata (outbox)»
- `messageId` text?, `accepted`/`rejected` text JSON? `string[]`, `error` text? (ripulito, niente credenziali, max 1000)
- `customerId`, `jobId`, `serviceId` text? SENZA FK (lo storico sopravvive alle cancellazioni)
- `ref` text? (es. `renewal_reminder:<id>`, `share:<id>`, `status_event:<id>`), `resendOfId` text?, `resentAt` timestamp? (presa del reinvio), `byUserId` text? (null = automatico)
- `createdAt` timestamp, `sentAt` timestamp?
Indici: `createdAt`, `(status, createdAt)`, `(kind, createdAt)`, `customerId`, `jobId`.
Conservazione: il monitor worker una volta al giorno cancella le righe più vecchie di 365 giorni (`EMAIL_LOG_RETENTION_DAYS` costante in dominio), svuota `text`/`html` oltre 90 (`EMAIL_LOG_BODY_RETENTION_DAYS`) e marca `sconosciuto` le `in_invio` più vecchie di 1 ora.

## 2. Registro email — intreccio tecnico

### 2.1 Interfaccia `Mailer` (src/server/deps.ts)
```ts
export type EmailMeta = { kind: EmailKind; customerId?: string|null; jobId?: string|null;
  serviceId?: string|null; ref?: string|null; byUserId?: string|null; resendOfId?: string|null };
export type SendResult = { messageId: string|null; accepted: string[]; rejected: string[]; transport: "smtp"|"outbox"; logId: string|null };
send(msg: {...come oggi..., meta: EmailMeta}): Promise<SendResult>;
```
`meta` è obbligatorio: il compilatore costringe ogni chiamante (status, quote, signature, receipt-email, renewal-reminders, notify, files/shares, email/test-send e i wrapper in email/send.ts) a dichiarare tipo e collegamenti. `mailer.ts` (smtp + outbox) restituisce `messageId/accepted/rejected` invece di `void`.

### 2.2 Decoratore `withEmailLog(inner, db, now)` (nuovo `src/server/email-log.ts`)
1. INSERT riga `in_invio` (text/html troncati, metadati allegati). Se l'INSERT fallisce: `console.error` e si invia comunque (il registro non deve MAI bloccare un'email) → `logId: null`.
2. `await inner.send(msg)`.
3. Successo → UPDATE `inviata`, `sentAt`, messageId, accepted, rejected, transport. Se un destinatario `to` è tra i `rejected` (o sono rifiutati tutti) → `errore` con error «rifiutata dal server: …»; se è rifiutata solo la copia nascosta resta `inviata`, con i `rejected` registrati. L'esito finale sovrascrive anche un `sconosciuto` messo nel frattempo dalla pulizia.
4. Eccezione → UPDATE `errore` + error ripulito, poi rilancia l'eccezione originale (i chiamanti mantengono il comportamento attuale: renewal-reminders continua i suoi retry, status registra `errore`, ecc.).
Collegato in `deps.ts` in produzione e anche nei test/e2e (il transport outbox viene registrato come `outbox`). L'idempotenza dei rinnovi resta in `renewal_reminder`; il registro registra tentativi, non sostituisce i claim.

### 2.3 Reinvio
Azione admin `resendEmail(id)`: consentita solo se stato `errore|sconosciuto`, non già reinviata, nessun allegato, testo ancora conservato e non troncato. Prima dell'invio la riga viene presa con un UPDATE condizionato su `resentAt`: due richieste insieme inviano una volta sola; un tentativo fallito si reinvia dalla propria riga. Reinvia stessi destinatari/oggetto/corpi con `meta.kind` originale, `resendOfId`, `byUserId` = admin. Per righe con allegati la UI mostra «Contiene allegati: reinvia dalla pagina del progetto» con link al progetto. Per i promemoria di rinnovo (`ref renewal_reminder:<id>`) si linka alla scheda del cliente, dove esiste già il reinvio manuale. Il dettaglio di un'email reinviata avvisa: «Il reinvio non aggiorna l'esito mostrato sul progetto». Oltre i 90 giorni al posto dell'anteprima: «Contenuto non più conservato (oltre 90 giorni)».

### 2.4 Pagina `/email` («Email inviate», solo admin)
- Voce `adminOnly` in `SECONDARY_NAV` (icona `MailCheck`), `requireAdmin()` su pagina e su ogni azione.
- In alto: riepilogo ultimi 7 giorni (inviate / errori / sconosciute / outbox), gli errori cliccabili come filtro.
- Filtri in URL: `stato`, `tipo`, `q` (destinatario o oggetto, LIKE con escape), `cliente` (id), `dal`/`al`.
- Tabella (pattern jobs-table: tabella da md, card su telefono): data/ora, tipo (badge), destinatario, oggetto, esito (badge: verde inviata, rosso errore, ambra sconosciuta, grigio outbox / in invio), cliente.
- Paginazione a cursore: 100 righe, link «Più vecchie» con `?prima=<createdAt ms>_<id>`.
- Dettaglio (Dialog/Sheet): metadati completi, errore, messageId, accettati/rifiutati, allegati, link a cliente/progetto/servizio, anteprima html in `<iframe sandbox="" srcDoc>` (nessuno script) o testo in `<pre>`; pulsante Reinvia secondo 2.3.
- Scheda cliente (`clienti/[id]`): card «Ultime email» con le ultime 5 del cliente + «Vedi tutte» → `/email?cliente=<id>` (solo admin).

## 3. Servizi aggiuntivi — UI
- Card servizi del cliente: i figli subito sotto il principale, rientrati, badge «aggiuntivo»; ogni riga mostra prezzo/periodo, prossima scadenza, metodo di pagamento, stato derivato: `attivo` | `in scadenza` (entro il primo preavviso effettivo) | `scaduto · da pagare` (nextRenewalAt < oggi) | `da incassare` (un qualsiasi renewal_log del servizio con paymentStatus `da_incassare`) | `cessato`. Funzione pura `serviceState(service, hasUnpaid, settings, today)` in src/domain con test.
- Azione riga «Aggiungi servizio aggiuntivo» sui servizi principali → stesso service-form-dialog precompilato: parentServiceId, tipo `spazio_aggiuntivo`, inizio oggi, periodo annuale, metodo = quello del principale.
- Form servizio: «Servizio principale» (select tra i servizi attivi senza genitore dello stesso cliente, opzionale), «Metodo di pagamento», «Avvisi di scadenza»: radio «Come da impostazioni (N giorni prima)» / «Personalizzati» + input giorni separati da virgola. Con un principale: pulsante «Allinea alla scadenza del principale» che imposta nextRenewalAt = scadenza del principale (solo se successiva all'inizio) e mostra «Il primo periodo è più corto: adegua il prezzo se serve». Nessun pro-rata automatico.
- Rinnovo → «Registra rinnovo» (sostituisce la conferma secca di «Rinnovato», nella card cliente e in /rinnovi): dialog con importo (default prezzo), metodo (default del servizio), «Pagato» sì/no (default sì) + data pagamento (default oggi) + nota. Scrive renewal_log con i campi pagamento e avanza la scadenza come oggi (transazione esistente). Per i domini: stesso dialog, campi pagamento opzionali.
- /rinnovi: sezione/filtro «Da incassare» (righe renewal_log `da_incassare`) con azione «Segna pagato» (data, metodo, nota); i servizi scaduti non rinnovati mostrano «scaduto · da pagare» e l'ultimo sollecito inviato.

## 4. Notifiche al cliente — logica
### 4.1 Avvisi prima della scadenza
`currentStage`: per i servizi, se `reminderDays` è valorizzato usa quella lista, altrimenti la regola attuale (leadDays + effectiveLeadDays per periodi brevi). `listRenewals` porta `reminderDays`, `paymentMethod`, `parentServiceId` (e descrizione del principale). Comportamento per days >= 0 invariato.
### 4.2 Sollecito dopo la scadenza (solo servizi; i domini mantengono il comportamento attuale)
- Impostazioni nuove in `settings.renewals`: `overdueEnabled` (default false), `overdueFrom: string|null` (`YYYY-MM-DD`, default null), `overdueDays: number[]` (default `[3, 15]`, giorni DOPO la scadenza, 1–90, max 3 valori), `overdueSubject`, `overdueBody` (template default in italiano, cortese).
- Il passaggio spento → acceso, riconosciuto dal server al salvataggio, scrive `overdueFrom` = oggi (Roma); spegnendo resta, riaccendendo riparte. Si sollecitano solo le scadenze `>= overdueFrom` (null = nessuna). L'editor lo dice: «I solleciti riguardano i servizi che scadono da oggi in poi: quelli già scaduti restano nell'elenco «scaduto · da pagare» in Rinnovi.»
- Quando days < 0 (scaduto, non rinnovato, non cessato, reminderEnabled): stage = il più grande `o` in overdueDays con `o <= -days`; memorizzato come `leadDays = -o` (negativo ⇒ sollecito). Nessun `o` ⇒ nessun invio. Oltre `max(overdueDays)+30` giorni ⇒ più nulla (niente solleciti vecchissimi al primo avvio).
- Stesso claim/unique index/retry/BCC del flusso esistente; template scelto dal segno di leadDays; meta.kind `sollecito` vs `rinnovo`.
- Un servizio rinnovato (nextRenewalAt avanzata) esce automaticamente dai solleciti.
- Retrocompatibilità: prima di questa funzione, passata la scadenza non partiva più nulla (nemmeno per un servizio mai avvisato). I solleciti sono quindi un invio nuovo: per questo nascono spenti.
### 4.3 Istruzioni di pagamento nelle email
- Impostazione `settings.payments.instructions: Partial<Record<PaymentMethod, string>>` (max 500 caratteri ciascuna, es. IBAN e intestatario), editor in /impostazioni/rinnovi (sezione «Pagamenti»).
- Segnaposto `{{pagamento}}` per i template di avviso e sollecito (elenco consentito in settings-validation, inserito nei default): per ciascun metodo distinto degli elementi del gruppo, «Metodo: istruzioni». Vuoto se nessuno. Nell'elenco elementi ogni servizio aggiuntivo indica «(aggiuntivo di: <descrizione principale>)».
- Se c'è almeno un'istruzione di pagamento e il testo dell'avviso o del sollecito non ha `{{pagamento}}`, l'editor lo segnala (senza bloccare) con il pulsante «Inserisci {{pagamento}}».
- Anteprima e invio di prova del template sollecito in src/server/email/catalog.ts.

## 5. Test
- Unit: serviceState; validazione reminderDays/parent (stesso cliente, un livello, no figlio-di-figlio); currentStage con override e solleciti (bordi: giorno 0, -3, -15, -46); planReminders sceglie template sollecito; withEmailLog (successo, errore rilanciato e registrato, INSERT fallita non blocca, rejected totale ⇒ errore); sweep sconosciuto e retention; query pagina email (filtri, cursore); resendEmail (rifiuta allegati/stato inviata, non-admin); registrazione pagamento e Segna pagato.
- E2E (desktop): cliente → servizio principale → aggiuntivo allineato → Registra rinnovo da incassare → Segna pagato; /email mostra le email outbox generate.

## 6. Merge con il lavoro non committato
Il ramo parte da HEAD; nella cartella principale c'è lavoro non committato di un'altra sessione (Posta, Google Calendar, preventivo link, …) con migrazioni nuove. All'integrazione: rebase sul loro commit, rigenerare la migrazione `servizi_aggiuntivi` con `npm run db:generate` dopo il rebase (non fondere snapshot a mano) e far passare tsc: ogni nuova chiamata a `mailer.send` aggiunta nel frattempo fallirà la compilazione finché non dichiara `meta` — è voluto.

## 7. Decisioni dopo la revisione (2026-12-08)
1. Solleciti spenti di default e solo per le scadenze dal giorno dell'accensione (§4.2).
2. Cliente rifiutato = errore anche con la copia nascosta accettata, nel registro e nel promemoria (§2.2).
3. Righe del registro per 365 giorni, testo e html per 90 (§1.3, §2.4).
4. «Da incassare» se un qualsiasi rinnovo del servizio non è pagato (§3).
5. Avviso nell'editor quando `{{pagamento}}` manca (§4.3); il pulsante lo mette in fondo, prima del saluto predefinito.
6. Il reinvio non aggiorna l'esito sul progetto: lo si dice nel dettaglio (§2.3).
7. Giorno dei rinnovi: `renewalAnchorDay` = giorno della data scelta, con due eccezioni: se è la fine di un mese corto rispetto al giorno di inizio (iniziato il 31, scadenza 28 febbraio) resta 31; un aggiuntivo allineato prende il giorno del principale. Cambia solo quando cambia la data.
