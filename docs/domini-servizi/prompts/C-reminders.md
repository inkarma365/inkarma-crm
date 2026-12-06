# Modulo C — Email automatiche di rinnovo + impostazioni (modello: gpt-6.2-sol, reasoning high)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §5.C; i tuoi file DESIGN §6 riga C.

## Obiettivo
Un mese prima (configurabile) della scadenza di un dominio gestito da noi o del rinnovo di un servizio, il
cliente riceve un'email che lo avvisa del pagamento: **una sola email** per cliente e data di scadenza con tutte
le voci, importi e totale. Mai doppioni (due processi durante un reload pm2, tick ripetuti), errori ritentati
con giudizio, tutto visibile al team nella scheda cliente. Sostituisci lo stub `src/server/renewal-reminders.ts`.

Codice da leggere: `src/server/renewals.ts` (`listRenewals`, unica fonte delle voci), `src/domain/billing-period.ts`
(`effectiveLeadDays`), `src/db/schema.ts` (`renewalReminder`: leggi il commento sul claim), `src/server/quote.ts`
e `src/server/receipt-email.ts` (come il CRM manda email ai clienti), `src/server/settings.ts`,
`src/domain/settings-validation.ts`, `src/domain/templates.ts`, `src/domain/rome-time.ts`, `src/lib/format.ts`,
le pagine `src/app/(app)/impostazioni/**` (in particolare `messaggi`) e `src/components/settings/**`.

## Motore (`runRenewalReminders`, `resendReminder`, funzioni pure esportate per i test)
Implementa esattamente l'algoritmo di DESIGN §5.C. Dettagli:
- «Oggi» = `romeDateKey(deps.now())`; ora di Roma con `romeParts`. Finestra = `listRenewals(db, { fromKey: oggi,
  toKey: oggi + max(soglie effettive) })`.
- Separa una funzione pura `planReminders(items, existingRows, settings, todayKey)` → gruppi da inviare, così la
  logica delle soglie è testabile senza DB. Casi da coprire: voce creata a 5 giorni dalla scadenza con soglie
  [30, 7] → solo soglia 7; voce mensile e annuale con la stessa scadenza → soglie diverse, email diverse; voce
  aggiunta dopo che il gruppo era già stato inviato → nuova email solo con lei; voce scaduta → niente;
  `reminderEnabled` falso → niente; dominio non gestito → già escluso da `listRenewals`.
- Claim: `INSERT … ON CONFLICT DO NOTHING` (drizzle `onConflictDoNothing`) e controllo delle righe inserite;
  invio fuori dalla transazione; esito scritto dopo. Ritenta `errore` con `attempts < 3` dopo 1 h (claim con
  `UPDATE` condizionato); `in_invio` > 1 h → `errore`, `attempts = 3`, messaggio «Invio interrotto: verifica
  se l'email è partita prima di reinviarla».
- Email in testo semplice. Variabili: `{{cliente}}` (per le aziende la ragione sociale), `{{azienda}}`
  (`settings.company.name`), `{{scadenza}}` (gg/mm/aaaa), `{{giorni}}`, `{{elenco}}`, `{{totale}}` (`formatEuro`;
  «da definire» se nessun importo noto). Bcc all'email aziendale se `bccCompany` e se diversa dal destinatario.
- Estendi `Mailer.send` con `bcc?: string` (`src/server/deps.ts`, `src/server/mailer.ts`: SMTP e outbox, che
  deve registrare anche `bcc`), senza rompere i chiamanti e i test esistenti.
- `resendReminder(db, reminderId, deps, byUserId)`: per righe `errore` o `non_inviata_no_email` (se ora il cliente
  ha l'email); ricalcola il testo con le voci ancora attive; aggiorna la stessa riga.

## Impostazioni
- Validazione in `src/server/settings.ts` (`patchSchema`) e, se serve, `src/domain/settings-validation.ts`, con i
  limiti di DESIGN §5.C e messaggi italiani; segnaposto ammessi per `renewals.subject/body` come fa `templateText`.
  `alertUserIds`: solo id di utenti esistenti (controllo in `updateSettings` o nell'action). Nota: `deepMerge`
  sostituisce gli array (bene per `leadDays` e `alertUserIds`).
- Pagina `/impostazioni/rinnovi` (solo admin, `requireAdmin`), link nella pagina Impostazioni accanto alle altre
  voci. Sezione «Email di rinnovo ai clienti»: attiva/disattiva, giorni di preavviso (es. «30, 7»), preavviso per
  servizi mensili/bimestrali, ora di invio, copia all'email aziendale, oggetto, testo con l'elenco dei segnaposto
  cliccabili, anteprima live su dati d'esempio, pulsante «Invia una prova a me» (all'email dell'admin, oggetto
  con «[PROVA]»). Sezione «Avvisi sui siti»: chi riceve gli avvisi (elenco utenti con caselle; nessuno = tutti gli
  amministratori), dopo quanti controlli falliti, avviso al ritorno online. Segui lo stile di `impostazioni/messaggi`
  (salvataggio, guardia modifiche non salvate se presente, toast).

## Riquadro cliente — `src/components/customer/reminders-card.tsx` (`CustomerRemindersCard`)
Server component: ultime 10 email di rinnovo del cliente (data invio, scadenza, voci, stato con badge: Inviata,
Errore + messaggio, Senza email del cliente, In invio), azione «Invia di nuovo» dove consentita (server action in
un file tuo, ad es. `src/components/customer/reminders-actions.ts`), e riga «Prossimo promemoria: <data> (<voci>)»
calcolata con la stessa `planReminders` sui prossimi 120 giorni. Se il cliente non ha email e ha voci con
promemoria attivo: avviso «Aggiungi l'email del cliente per inviargli i promemoria». Se non c'è nulla, `null`.

## Test (vitest)
`planReminders` (tutti i casi sopra + confini: esattamente 30 giorni, 0 giorni, `sendHour`), integrazione su DB in
memoria con `testDeps` (una email per gruppo, bcc, nessun doppione con due `runRenewalReminders` concorrenti via
`Promise.all`, errore SMTP → ritenti fino a 3, `in_invio` vecchia, cliente senza email, `resendReminder`),
validazione impostazioni (valori fuori limite, segnaposto sconosciuto, id utente inesistente).
