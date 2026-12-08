# Fase G — correzioni dopo la review finale (Opus 5.5)

Stesse regole della fase F (leggi l'intestazione di `docs/assistenza/prompts/F-correzioni.md`: solo i
tuoi file, nessun git stash/checkout/reset/commit, altre sessioni lavorano su file Posta, un test di
regressione per ogni correzione, tsc/eslint/vitest, report). La review è
`docs/assistenza/reports/R-finale-opus.md`: i numeri «#n» sono i difetti minori, «M n» i miglioramenti.
Report in `docs/assistenza/reports/G<n>.md`. `export PATH=$HOME/.local/node22/bin:$PATH` prima di tutto.

## G1 — lato pubblico, anti-bot, email (file di F1)

Possiedi `src/server/tickets/{public,antibot,uploads,emails,files}.ts`, `src/app/tickets/**`,
`src/components/tickets/public/**`, i test `tests/unit/tickets-{public,antibot,uploads,emails,files,f1-hardening}*.test.ts`.

- **#1 + M1**: nella verifica senza scritture controlla anche `ticket_pow_used` (sola lettura → «già
  usata» con `refresh`); consuma la sfida **prima** degli scarti silenziosi (subito dopo il controllo DNS),
  così scarto e creazione consumano allo stesso modo e una sfida spesa non diventa un oracolo. I file si
  leggono comunque solo dopo la verifica senza scritture.
- **#4**: il messaggio onesto sul limite delle conferme restituisce anche `refresh: true` (il modulo
  chiede una sfida nuova).
- **M5**: oltre ai bucket per tipo, un tetto complessivo di email automatiche per indirizzo
  (6/ora, 15/giorno) controllato insieme a quello del tipo (stessa transazione di `takeSlot`, nessuno
  slot consumato se uno dei due è pieno).
- **M8 (parte tua)**: test del ramo di `customerReply` in cui lo spostamento degli allegati verso il
  nuovo ticket fallisce (mock di `./files`).

## G2 — scrivania, core, dominio (file di F3)

Possiedi `src/server/tickets/{staff,core,staff-reply}.ts`, `src/domain/tickets/**`,
`src/app/(app)/assistenza/**`, `src/components/tickets/staff/**`, i test
`tests/unit/tickets-{staff,core,sla,status,domain}*.test.ts` e gli altri test di dominio ticket.

- **#2**: in `transitionPatch` (`status.ts` ~143) all'uscita da `in_attesa_cliente` azzera
  `slaWarnedAt`/`slaBreachedAt` solo se `firstResponseAt` è valorizzato (la prima risposta non è mai
  stata in pausa). Test: un solo avviso per la scadenza della prima risposta.
- **#5 + M6**: una richiesta web mai confermata (`channel === "web" && !confirmedAt`) è trattata come
  `da_confermare` ovunque per lo staff, anche quando è `spam`: dettaglio → 404 per gli operatori (gli
  amministratori la vedono ma **senza** link al portale/token e senza azioni tranne spam/non spam), nessun
  link al portale nel pannello, `notSpam` riservato agli amministratori per queste richieste.
- **#8**: `notSpam` su una richiesta web mai confermata più vecchia di 48 ore (la soglia della pulizia,
  importala o definiscila una volta sola nel dominio) → errore chiaro («Richiesta mai confermata dal
  cliente e scaduta: non si può ripristinare»).
- **#6 + M7**: unione con bozze: prima della transazione, se la sorgente ha una risposta `programmata` o
  `in_invio` → `UserError` («Attendi l'invio della risposta in corso prima di unire»); le bozze ancora
  modificabili della sorgente si scartano come oggi; se la destinazione ha già una bozza aperta e la
  sorgente porterebbe un'altra bozza in uno stato «aperto» per l'indice `mail_draft_ticket_open_uq`,
  nessuna violazione deve arrivare all'utente: in ogni caso un'eventuale violazione dell'indice si
  traduce in `UserError` chiaro. Test che riproduce il caso della review.
- **#7**: `mergePreview` applica alla sorgente gli stessi controlli di `mergeTickets` (confermata,
  non unita altrove, accesso) → «Richiesta non trovata».
- **#9 + M9**: nella transazione dell'unione ripeti **tutti** i controlli iniziali su sorgente e
  destinazione (stati, `mergedIntoId`, conferma, email); se falliscono, ripristina i file e restituisci
  l'errore.

## G3 — ingresso email, AI, impostazioni (file di F2/F4)

Possiedi `src/server/tickets/{intake,ai,replies,worker}.ts`, `src/domain/mail/heuristics.ts`
(additivo, comportamento Posta invariato), `src/server/mail/sync.ts` (additivo, solo se serve),
i test `tests/unit/tickets-{intake,ai,replies,worker,f2-schema}*.test.ts`, un test nuovo per
`src/server/settings.ts` (non modificare settings.ts).

- **#3**: `skipAck` usa la stessa regola di `authFailed` in `heuristics.ts` (~94: DMARC superato
  prevale su SPF fallito); esportala se serve.
- **M3**: `X-Auto-Response-Suppress` da solo non rende un messaggio `isAutomated` (non va ignorato):
  serve solo a non mandare la ricevuta. Valuta come portarlo all'intake senza nuova colonna (es. la sync
  lo considera solo per un flag già esistente o l'intake rilegge le intestazioni salvate, se ci sono); se
  servirebbe una nuova colonna, **non** farla: togli solo `X-Auto-Response-Suppress` da `isAutomated` e
  scrivilo nel report.
- **M4**: `retryAutoDrafts` (`ai.ts` ~542) al massimo 2 bozze per giro, e non deve bloccare il resto
  del giro del worker oltre il tempo di quelle 2.
- **M8 (parte tua)**: test che `getSettings` ignora le righe `ticket_reply:*` / `ticket_autodraft:*`
  e che `readStored` non le legge.
