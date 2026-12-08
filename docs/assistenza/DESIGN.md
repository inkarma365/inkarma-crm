# Assistenza — sistema di ticket collegato a supporto@ — design

Stato: progettato il 2026-12-08 su richiesta del titolare. È il **contratto** per gli agenti che lo
implementano (prompt in `docs/assistenza/prompts/`, report in `docs/assistenza/reports/`).

## Obiettivo

Un sistema di ticket di assistenza dentro il CRM, legato alla casella di supporto (in produzione
`supporto@inkarma.it`, già configurabile come casella del modulo Posta):

1. **Parte pubblica senza registrazione** su `/tickets`: il cliente apre una richiesta con un modulo,
   la conferma dal link che riceve per email e la segue su una pagina privata (`/tickets/<token>`)
   dove legge le risposte, risponde, chiude, riapre e lascia un voto.
2. **Ingresso via email**: le email nuove che arrivano nella casella di supporto diventano ticket; le
   risposte dei clienti (via email o dal portale) si agganciano al ticket giusto.
3. **Scrivania interna** `/assistenza`: coda con viste e filtri, assegnazione, stati, priorità, SLA in
   orario lavorativo, note interne, risposte pronte, unione dei doppioni, spam e blocco mittenti.
4. **Intelligenza**: smistamento AI (categoria, priorità, riassunto, sentimento, spam, informazioni
   mancanti), bozza di risposta AI con knowledge base e skill della casella, ticket simili già risolti,
   riconoscimento del cliente e dei doppioni, assegnazione automatica per categoria. **Nessuna risposta
   parte mai da sola**: come nella Posta, ogni risposta al cliente la invia una persona.
5. **Protezioni antibot** stratificate, così il modulo pubblico non intasa la coda né la casella e non
   può essere usato per bombardare di email indirizzi altrui.
6. **Dominio non indicizzato**: tutto `crm.inkarma.it` è `noindex` (intestazione, meta e `robots.txt`).

## Non obiettivi (prima versione)

- Niente account cliente, niente login cliente: l'accesso è il token del link.
- Niente chat in tempo reale, niente widget da incorporare in altri siti.
- Niente FAQ pubblica / deflessione con la knowledge base (la KB può contenere informazioni interne).
- Niente CAPTCHA di terze parti (Google, Cloudflare): nessun dato del visitatore va a servizi esterni.
- Niente invio automatico di risposte scritte dall'AI, in nessun caso.

## Vincoli dell'ambiente

Gli stessi della Posta ([docs/posta/DESIGN.md](../posta/DESIGN.md) «Vincoli»): Next.js 16 App Router,
React 19, Drizzle su `node:sqlite` (sincrono), zod 4 da `@/lib/zod-it`, Tailwind 4 + shadcn/ui,
vitest, Playwright, Node 22 (`~/.local/node22/bin`). Nessun modulo nativo, **nessuna dipendenza npm
nuova** (tutto si fa con `node:crypto`, `node:dns` e quello che c'è). pm2 riavvia oltre 400 MB: niente
file interi in memoria oltre i limiti dichiarati. Due processi convivono per qualche secondo durante un
`pm2 reload`: claim atomici e indici unici, mai stato condiviso solo in memoria per ciò che deve valere
tra processi (limiti di frequenza, sfide usate). Repo pubblico: negli esempi `cliente@example.com`,
`supporto@example.com`.

## Riuso del modulo Posta (importante)

- La **casella di supporto** è un `mail_account` normale. Le impostazioni `tickets.accountId` la
  indicano. Sincronizzazione IMAP, smistamento AI dei messaggi, invio SMTP, cartella Inviata, bozze e
  approvazione sono quelli della Posta: il ticketing **non** riscrive nulla di tutto questo.
- **Accesso**: può usare l'assistenza chi può accedere alla casella di supporto
  (`canAccessAccount(db, user, tickets.accountId)`): gli amministratori sempre, gli operatori con una
  riga in `mail_account_access`. Le notifiche push vanno a `mailNotifyUserIds(db, accountId)`.
- **Risposte al cliente** = bozze `mail_draft` della casella di supporto con la nuova colonna
  `ticketId`, approvate con `approveDraft` e spedite dal worker della Posta (regola di ferro intatta).
- **AI**: client OpenRouter, budget (`budgetState`), knowledge base e skill della casella di supporto,
  `ai_run` per i costi. `aiEnabled=false` sulla casella = nessun contenuto dei ticket va all'AI.
- Email ai clienti con l'aspetto del CRM: `composeEmail` / `brandWithLogo` di `src/server/email/`,
  spedite però con l'**SMTP della casella di supporto** (`getSmtpPort().send(getAccountCredentials(...),
  …)`), così il mittente è `supporto@` e le risposte del cliente tornano lì.

## Architettura

```
src/domain/tickets/          tipi, enum, etichette, zod, funzioni pure: stati, SLA in orario
                             lavorativo (festività italiane), codice e tag nell'oggetto, abbinamento
                             email→ticket, proof-of-work, testo/link, limiti
src/server/tickets/
  core.ts                    creazione ticket, messaggi, eventi, cambi di stato, SLA, accesso, notifiche
  staff.ts                   letture e modifiche dalla scrivania (elenco, dettaglio, campi, note,
                             unione, spam, blocchi, risposte pronte)
  public.ts                  flusso pubblico: modulo, conferma, portale, risposta, chiusura, voto, recupero
  antibot.ts                 sfide proof-of-work, limiti di frequenza su DB, honeypot, controllo MX, blocchi
  uploads.ts                 allegati caricati dal web (disco, tipi dai byte, quota)
  emails.ts                  email transazionali al cliente dalla casella di supporto
  intake.ts                  email in arrivo → ticket nuovo o messaggio di un ticket esistente
  replies.ts                 bozze di risposta legate al ticket, invio, riconciliazione con mail_draft
  ai.ts                      smistamento AI e bozza AI del ticket
  worker.ts                  giro periodico (ingresso email, riconciliazione, AI, SLA, chiusure, pulizie)
src/app/tickets/             pagine pubbliche (modulo, inviato, recupera, portale [token])
src/app/(app)/assistenza/    scrivania (elenco, dettaglio [code])
src/app/(app)/impostazioni/assistenza/   impostazioni (solo amministratori)
src/app/api/assistenza/      allegati web (solo sessione)
src/components/tickets/      componenti (pubblici in public/, interni in staff/)
```

## Dati

Migrazione nuova (`npx drizzle-kit generate --name assistenza`) + SQL a mano in fondo per FTS5
(come `mail_message_fts`). Id `text` UUID, date `timestamp_ms` con l'helper `ts()`, booleani
`integer({ mode: "boolean" })`, JSON con `json<T>()`. Gli enum sono array `as const` esportati da
`src/domain/tickets/types.ts`.

### Enum ed etichette

```ts
TICKET_STATUSES = ["da_confermare", "nuovo", "in_lavorazione", "in_attesa_cliente", "risolto", "chiuso", "spam"]
// etichette staff: Da confermare, Nuovo, In lavorazione, In attesa del cliente, Risolto, Chiuso, Spam
// testo per il cliente (portale, «Lei»): «In attesa di conferma», «Ricevuta», «In lavorazione»,
// «In attesa di una sua risposta», «Risolta», «Chiusa» (spam: il portale mostra «Chiusa»)
ACTIVE_STATUSES = ["nuovo", "in_lavorazione", "in_attesa_cliente"]
TICKET_CATEGORIES = ["sito", "email", "dominio_hosting", "modifiche", "amministrazione", "commerciale", "altro"]
// per il cliente: «Il sito non funziona o ha un problema», «Email e caselle di posta»,
// «Dominio, hosting o certificato», «Richiesta di modifiche o contenuti», «Fatture e pagamenti»,
// «Nuovo progetto o preventivo», «Altro»
TICKET_PRIORITIES = [0, 1, 2, 3] // Bassa, Normale, Alta, Urgente (stesse etichette di PRIORITY_LABELS della Posta)
TICKET_CHANNELS = ["web", "email"]
TICKET_MESSAGE_KINDS = ["cliente", "staff", "nota"]
TICKET_MESSAGE_SOURCES = ["web", "email", "crm"]
TICKET_AI_STATUSES = ["da_fare", "in_corso", "fatto", "saltato", "errore"]
TICKET_SENTIMENTS = ["positivo", "neutro", "negativo", "arrabbiato"]
TICKET_EVENT_TYPES = ["creato", "confermato", "stato", "priorita", "categoria", "assegnato", "cliente",
  "progetto", "oggetto", "tag", "unito", "spam", "non_spam", "riaperto", "voto", "ai", "sla_avviso",
  "sla_scaduto", "email_inviata", "email_errore", "mittente_diverso", "doppione"]
TICKET_BLOCK_KINDS = ["email", "dominio"]
TICKET_MAIL_OUTCOMES = ["in_corso", "collegato", "creato", "ignorato"]
```

Il **codice** del ticket è `T-<number>` (`number` da `nextSequence(db, "ticket")` + 999: il primo è
`T-1000`). Nell'oggetto delle email compare come tag `[T-1000]`; riconoscimento con
`/\[T-(\d{4,9})\]/` (funzione pura `parseTicketTag(subject): number | null`, `ticketTag(number)`).

### `ticket`

| colonna | tipo | note |
| --- | --- | --- |
| `id` | text pk | |
| `number` | int unique | |
| `publicToken` | text unique | 32 byte casuali base64url (43 caratteri): è l'accesso al portale |
| `status` | enum | default `nuovo` |
| `channel` | `web`\|`email` | |
| `category` | enum | default `altro` |
| `categoryLocked`, `priorityLocked` | bool | true quando lo staff li cambia a mano: l'AI non li tocca più |
| `priority` | int 0–3 | default 1 |
| `subject` | text | max 200 |
| `requesterName` | text | max 100 |
| `requesterEmail` | text | minuscolo, max 254 |
| `requesterPhone`, `requesterCompany` | text null | max 40 / 120 |
| `customerId` | FK `customer` set null | |
| `customerMatch` | `email`\|`dominio`\|`staff` null | come è stato riconosciuto il cliente |
| `jobId` | FK `job` set null | progetto collegato |
| `domain` | text null | sito o dominio indicato (normalizzato, minuscolo, senza schema) |
| `assigneeId` | FK `user` set null | |
| `tags` | json string[] | max 8, ognuno max 30 |
| `blocking` | bool | il cliente ha indicato «il sito è fermo / non posso lavorare» |
| `language` | text null | ISO 639-1 |
| `sentiment` | enum null | |
| `aiSummary` | text null | max 300 |
| `aiTriage` | json null | uscita completa dello smistamento (`TicketTriage`) |
| `aiStatus` | enum | default `saltato`; `da_fare` quando il ticket diventa attivo |
| `aiAttempts` | int | default 0 |
| `aiRetryAt` | ts null | come `triageRetryAt` della Posta |
| `aiDraftedAt` | ts null | bozza AI automatica già fatta (mai più di una) |
| `possibleDuplicateOfId` | text null | id di un altro ticket |
| `mergedIntoId` | text null | ticket in cui è stato unito |
| `previousTicketId` | text null | ticket chiuso da tempo a cui il cliente ha risposto |
| `firstResponseDueAt`, `firstResponseAt` | ts null | |
| `resolutionDueAt` | ts null | |
| `waitingSince` | ts null | inizio dell'attuale `in_attesa_cliente` (pausa dello SLA di risoluzione) |
| `slaWarnedAt`, `slaBreachedAt` | ts null | avvisi già mandati per la scadenza attuale (azzerati quando la scadenza cambia) |
| `lastCustomerAt`, `lastStaffAt` | ts null | ultimo messaggio del cliente / ultima risposta inviata |
| `confirmedAt`, `resolvedAt`, `closedAt` | ts null | |
| `ackSentAt` | ts null | ricevuta inviata (o non dovuta: impostata senza inviare) — la manda il worker |
| `resolvedNoticeAt` | ts null | email «risolta + voto» inviata o non dovuta (risolto dal cliente stesso, csat spento) — la manda il worker; azzerata alla riapertura |
| `noticeAttempts` | int default 0 | tentativi falliti dell'email automatica in corso (ricevuta o risolta); azzerato quando una va a buon fine o ne parte una nuova |
| `csatRating` | int null 1–5 | |
| `csatComment` | text null | max 1000 |
| `csatAt` | ts null | |
| `ipHash` | text null | HMAC dell'IP di chi ha aperto dal web (vedi Antibot) |
| `createdAt`, `updatedAt` | ts | |

Indici: `status`, `(status, updatedAt)`, `assigneeId`, `customerId`, `requesterEmail`, `aiStatus`,
`firstResponseDueAt`, `resolutionDueAt`, `mergedIntoId`.

«**Da rispondere**» (derivato, nessuna colonna): ticket attivo con `lastCustomerAt` non nullo e
(`lastStaffAt` nullo o `lastCustomerAt > lastStaffAt`).

### `ticket_message`

| colonna | note |
| --- | --- |
| `id` text pk, `ticketId` FK cascade | |
| `kind` | `cliente`\|`staff`\|`nota` |
| `source` | `web`\|`email`\|`crm` |
| `authorUserId` | text null (staff) |
| `authorName` | text, istantanea del nome mostrato |
| `body` | testo, max 50 000 caratteri (per le email: `bodyText` senza le citazioni) |
| `mailMessageId` | FK `mail_message` set null, **unico** se non nullo (email ricevuta) |
| `emailMessageId` | text null, intestazione Message-ID (anche dopo che la riga `mail_message` sparisce) |
| `mailDraftId` | FK `mail_draft` set null, **unico** se non nullo (risposta dello staff) |
| `attachments` | json `TicketUpload[]` = `{ id, filename, mime, size }[]` (solo caricati dal web) |
| `foreignSender` | bool: arrivata da un indirizzo diverso dal richiedente |
| `createdAt` | |

Indici `(ticketId, createdAt)`, `emailMessageId`. FTS5 `ticket_message_fts(body)`
(`tokenize="unicode61 remove_diacritics 2"`, contentless come `mail_message_fts`, con trigger
insert/update of body/delete). Solo i messaggi `cliente` e `staff` entrano nella ricerca dei «simili»;
la ricerca dello staff copre anche le note.

### Altre tabelle

- `ticket_event` — `id`, `ticketId` FK cascade, `type` enum, `data` json (`{ from?, to?, note? }` e
  simili), `actor` `staff`\|`cliente`\|`sistema`\|`ai`, `userId` text null, `createdAt`. Indice
  `(ticketId, createdAt)`. Registro di tutto ciò che cambia.
- `ticket_mail_link` — `mailMessageId` text **pk** (nessuna FK: deve sopravvivere alla riga),
  `ticketId` text null, `outcome` enum, `reason` text null, `processedAt` ts. Un'email della casella
  di supporto viene esaminata una volta sola.
- `ticket_canned` — risposte pronte: `id`, `title` (max 80), `body` (max 5000), `category` enum null,
  `sortOrder`, `createdAt`, `updatedAt`. Variabili nel testo: `{{nome}}` (nome del richiedente),
  `{{codice}}`, `{{oggetto}}`, `{{link}}` (portale), `{{operatore}}`.
- `ticket_block` — `id`, `kind` `email`\|`dominio`, `value` (minuscolo), `note`, `createdById`,
  `createdAt`; unico `(kind, value)`.
- `ticket_rate` — `id` integer autoincrement, `bucket` text, `at` ts; indice `(bucket, at)`.
  Limiti di frequenza condivisi tra processi. Righe più vecchie di 2 giorni cancellate dal worker.
- `ticket_pow_used` — `id` text pk (id della sfida), `expiresAt` ts. Sfide già usate.
- **Posta**: `mail_draft` riceve la colonna `ticketId` text null (nessuna FK) con indice. È l'unica
  modifica a una tabella esistente.

### Impostazioni (blocco `tickets` in `setting`)

```ts
tickets: {
  enabled: false,             // false: /tickets mostra «servizio non disponibile», il worker non fa nulla
  accountId: null,            // string | null — casella di supporto (mail_account.id)
  emailIntake: true,          // le email nuove della casella diventano ticket
  intakeSince: null,          // string | null (ISO) — solo email ricevute dopo: impostato da solo quando
                              // si attiva l'ingresso o si cambia casella (mai storico importato)
  emailAck: true,             // conferma di ricezione automatica ai ticket arrivati via email
  aiTriage: true,
  aiAutoDraft: true,          // bozza AI pronta (mai inviata) dopo lo smistamento
  csat: true,                 // richiesta di voto alla risoluzione
  antiBot: "normale",         // "normale" | "alta" (difficoltà della prova di lavoro)
  privacyUrl: "",             // link all'informativa nel modulo (vuoto = sito aziendale se c'è)
  intro: "",                  // testo sopra il modulo, max 1000
  assignment: {},             // Partial<Record<TicketCategory, userId>> — assegnazione automatica
  businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: true },
  sla: {
    firstResponseHours: [24, 8, 4, 1],   // per priorità 0..3, in ore lavorative
    resolutionHours: [120, 40, 16, 8],
    urgent24x7: true,                    // priorità 3: ore solari, non lavorative
  },
  autoResolveDays: 7,         // in_attesa_cliente senza risposta per N giorni → risolto (0 = mai), 0–60
  autoCloseDays: 7,           // risolto → chiuso dopo N giorni, 1–60
  reopenDays: 30,             // risposta a un ticket chiuso da più di N giorni → ticket nuovo, 1–365
}
```

Validazione strict in `src/domain/settings-validation.ts` (orari `HH:MM`, `start < end`, giorni 0–6
unici, ore 1–2000 crescenti non richieste, `userId` esistenti verificati dal server), default in
`defaults.ts`, patch in `server/settings.ts` come gli altri blocchi. `deepMerge` tratta gli array come
foglie: va bene per `days` e per le ore SLA.

## Stati e regole

```
web:    da_confermare ──conferma──▶ nuovo
email:  ──────────────────────────▶ nuovo
nuovo ─(assegnazione, risposta, a mano)─▶ in_lavorazione
in_lavorazione ─(risposta «in attesa del cliente», default)─▶ in_attesa_cliente
in_attesa_cliente ─(messaggio del cliente)─▶ in_lavorazione   (nuovo se non assegnato)
attivi ─(staff «risolto», cliente «è risolto», risposta con «e segna risolto», autoResolveDays)─▶ risolto
risolto ─(autoCloseDays, a mano)─▶ chiuso
risolto/chiuso ─(messaggio del cliente)─▶ in_lavorazione (o nuovo)  evento «riaperto»
chiuso da più di reopenDays ─(messaggio del cliente)─▶ ticket NUOVO con previousTicketId
qualsiasi ─(staff/AI)─▶ spam ;  spam ─(«non è spam»)─▶ nuovo
unione: sorgente → chiuso + mergedIntoId (i messaggi passano al ticket di destinazione)
```

Funzione pura `nextStatusOnCustomerMessage(ticket, now, settings)` e
`canTransition(from, to, actor)` in `src/domain/tickets/status.ts`, testate. Ogni cambio scrive un
`ticket_event`. `resolvedAt`/`closedAt` si impostano entrando nello stato e si azzerano uscendone.

## SLA in orario lavorativo

Pure, in `src/domain/tickets/sla.ts`, testate a fondo (fuso Europe/Rome, ora legale inclusa):

- `isBusinessTime(date, cfg)`, `addBusinessMs(start, ms, cfg)`, `businessMsBetween(a, b, cfg)`.
- `cfg = { days, start, end, holidays }`. Con `holidays: true` sono esclusi i festivi nazionali italiani:
  1/1, 6/1, 25/4, 1/5, 2/6, 15/8, 1/11, 8/12, 25/12, 26/12 e il **lunedì di Pasqua** (calcolo di
  Pasqua con l'algoritmo di Gauss/Meeus, puro).
- `slaDueDates(priority, start, settings)` → `{ firstResponseDueAt, resolutionDueAt }`; priorità 3 con
  `urgent24x7` in ore solari.
- Partenza: `confirmedAt` (web) o `createdAt` (email). Se la priorità cambia **prima** della prima
  risposta, le scadenze si ricalcolano dalla partenza; dopo, solo `resolutionDueAt`.
- `firstResponseAt` = invio effettivo della prima risposta (`mail_draft.sentAt`), non l'approvazione.
- Pausa: entrando in `in_attesa_cliente` si salva `waitingSince`; uscendone, se `resolutionDueAt >
  waitingSince`, `resolutionDueAt = addBusinessMs(resolutionDueAt, businessMsBetween(waitingSince, now))`.
- Stato SLA mostrato: `ok`, `a_rischio` (≥ 80% del tempo lavorativo consumato), `scaduto`, `in_pausa`,
  `rispettato` (`slaState(ticket, now, cfg)` puro).
- Avvisi (worker): push all'assegnatario (o a tutti gli abilitati se non assegnato) a rischio
  (`slaWarnedAt`), e agli amministratori anche a scadenza (`slaBreachedAt`), una volta per scadenza.

## Parte pubblica

Tutte le pagine pubbliche usano `PublicShell`/`PublicHeader`/`PublicFooter`/`PublicContacts`
(`src/components/public/shell.tsx`), si rivolgono al cliente con il **«Lei»**, hanno `robots`
noindex, `referrer: no-referrer`, `Cache-Control: private, no-store` sulle pagine con token. Funzionano
a 360 px, in chiaro e scuro, passano axe.

### `/tickets` — nuova richiesta

- Se `tickets.enabled` è false o la casella non è configurata/attiva: «Il servizio di assistenza online
  non è al momento disponibile» + contatti aziendali.
- Campi: nome e cognome*, email*, telefono, azienda, sito o dominio interessato, categoria* (radio
  card con le etichette per il cliente e un suggerimento per ciascuna, es. per Email «indichi quale
  casella»), oggetto* (5–150), descrizione* (20–5000), «Il problema blocca il mio lavoro / il sito è
  fermo» (checkbox), allegati (fino a 3 immagini o PDF, 4 MB ciascuno, 8 MB in tutto), consenso privacy*
  con link a `privacyUrl`, campo trappola nascosto, sfida antibot.
- Validazione con zod (stessi schemi su client e server), errori sotto i campi, nessun dato perso
  in caso di errore (lo stato del form torna dal server action con i valori).
- Pulsante «Invia la richiesta» disabilitato con «Verifica antispam in corso…» finché la prova di lavoro
  non è risolta (in genere < 1 s), poi «Invia la richiesta».
- Esito (sempre lo stesso, anche se l'email ha già richieste o è bloccata): il form lascia il posto, nella
  stessa pagina (stato restituito dalla server action), al pannello «Le abbiamo inviato un'email a
  c***@example.com: apra il link per confermare la richiesta. Se non la trova, controlli lo spam.»
  (`maskEmail` puro). Nessun indirizzo nell'URL.
- `<noscript>`: senza JavaScript la prova di lavoro non si può fare: il messaggio lo dice e mostra
  l'email aziendale (`settings.company.email`) come alternativa.

### Conferma (doppio opt-in)

- Il ticket web nasce `da_confermare`, invisibile nella coda (solo la vista amministratore «Da
  confermare»), niente AI, niente notifiche, niente SLA.
- Email «Confermi la sua richiesta T-1000» dalla casella di supporto con il pulsante verso
  `/tickets/<token>`. La pagina mostra il riepilogo e il pulsante **«Confermo la richiesta»** (POST,
  server action): un GET non conferma mai (i filtri antispam delle aziende aprono i link).
- Conferma → `nuovo`, `confirmedAt`, SLA, assegnazione automatica, abbinamento cliente, controllo
  doppioni, AI in coda, push allo staff, email di ricevuta («Abbiamo ricevuto la sua richiesta T-1000,
  risponderemo entro …» con l'orario della prima risposta in parole: «entro oggi alle 17:00», «entro
  domani in mattinata» — funzione pura `promiseText(dueAt, now)`).
- Non confermati dopo **48 ore**: cancellati con i loro allegati (worker).

### `/tickets/<token>` — portale

- Token non valido (`/^[A-Za-z0-9_-]{43}$/`) o sconosciuto: 404 con i contatti (come `/s/[token]`).
- Ticket unito: «Questa richiesta è stata unita alla T-1010» con link al portale dell'altra **solo se**
  ha lo stesso `requesterEmail`.
- Ticket `chiuso` da più di 180 giorni: solo codice, oggetto, stato, nessuna conversazione.
- Altrimenti: codice, oggetto, stato con spiegazione per il cliente, date, la conversazione (messaggi
  `cliente` e `staff` **inviati** — `mail_draft.status = inviata` — mai note, mai eventi interni,
  mai bozze; lo staff appare come «<Nome> — Assistenza <azienda>» con solo il nome di battesimo),
  allegati web del cliente (solo nomi, non scaricabili), modulo di risposta (1–5000 caratteri, allegati
  come sopra), «Il problema è risolto» (se attivo), «Non è risolto: riapri» (se risolto o chiuso entro
  `reopenDays`), voto 1–5 con commento (se risolto/chiuso, `csat` attivo e non ancora votato; un link
  email `?voto=4` preseleziona il voto ma serve comunque il POST).
- Spam: il portale mostra «Chiusa» e nessun modulo.

### `/tickets/recupera`

Campo email + sfida antibot. Risposta sempre identica («Se ci sono richieste aperte associate a questo
indirizzo, le abbiamo inviato un'email con i link»). Se esistono ticket non spam degli ultimi 90 giorni
per quell'email, una sola email con i link (massimo 10). Limiti: 2 all'ora per email, 5 all'ora per IP.

## Antibot (`src/server/tickets/antibot.ts`, `src/domain/tickets/pow.ts`)

Strati, dal più economico; ogni rifiuto «silenzioso» è indistinguibile da un successo per chi invia.

1. **Proxy**: `/tickets` e `/tickets/*` sono path pubblici; i POST su `/tickets/*` hanno un tetto di
   **9 MB** (allegati) invece dei 512 KB delle altre pagine pubbliche, sempre con Content-Length
   obbligatorio (`publicPostTooLarge`).
2. **Campo trappola** `website` (fuori schermo, `aria-hidden`, `tabIndex=-1`, `autoComplete="off"`):
   pieno → successo finto, nessun ticket, evento di frequenza registrato.
3. **Sfida proof-of-work firmata** (niente servizi esterni):
   - `issueChallenge(now, bits)` → stringa `base64url(JSON {id, salt, bits, iat, exp}) + "." + HMAC`
     (SHA-256, chiave derivata da `BETTER_AUTH_SECRET` con etichetta `inkarma-ticket-pow-v1`, stesso
     schema di `src/server/google-calendar/oauth-state.ts`: in produzione senza segreto lancia, in dev
     c'è un ripiego fisso). `salt` 16 byte, `exp = iat + 2 h`.
   - Soluzione: `nonce` (stringa decimale, max 12 cifre) tale che `SHA-256(salt + ":" + nonce)` abbia
     almeno `bits` bit iniziali a zero.
   - Verifica: firma (`timingSafeEqual`), `exp > now`, **`now - iat ≥ 3 s`** (nessun umano compila il
     modulo in meno di 3 s), `bits ≥` minimo attuale, hash, e uso singolo (`INSERT` in
     `ticket_pow_used`; conflitto = già usata → rifiuto).
   - Difficoltà: 17 bit (`antiBot: normale`) o 19 (`alta`); +3 bit quando nell'ultima ora ci sono più di
     30 invii (carico anomalo). Il client calcola **sul thread principale a blocchi** (cede il controllo
     ogni ~4 000 hash con `setTimeout(0)`) con uno SHA-256 in JS puro (`src/lib/sha256.ts`, testato
     contro `node:crypto`), parte appena la pagina è idratata. Sfida scaduta: il client ne chiede una
     nuova con la server action `refreshChallengeAction` (limite 30 ogni 10 minuti per IP).
4. **Limiti di frequenza su DB** (`ticket_rate`, chiavi = HMAC con etichetta `inkarma-ticket-rate-v1`
   di `ip:<ip>` / `email:<indirizzo>` / costanti per i globali):
   - invii per IP: 3 ogni 10 minuti, 10 al giorno (saltato se l'IP è sconosciuto);
   - invii per email: 5 al giorno; e se l'email ha già **3 ticket `da_confermare`**: successo finto senza
     nuovo ticket (nessuna nuova email di conferma: impedisce di usare il modulo per bombardare una casella);
   - globale: oltre 30 invii/ora → difficoltà +3; oltre **100 invii/ora** il modulo risponde «Troppe
     richieste in questo momento: riprovi tra qualche minuto» e gli amministratori ricevono un push
     (una volta all'ora);
   - email automatiche verso lo stesso indirizzo (conferme, ricevute, recupero): massimo 3 all'ora e
     10 al giorno, poi non si inviano (il ticket lo registra);
   - risposte dal portale: 10 all'ora per ticket, 20 all'ora per IP; voto e chiusura: 10 all'ora per ticket.
5. **Contenuto**: email sintatticamente valida e dominio con record MX o, in mancanza, A/AAAA
   (`dns.promises`, timeout 3 s, risolutore iniettabile, cache 1 h in memoria; errori di rete =
   accettato); al massimo 5 link nella descrizione; HTML/BBCode di link (`<a `, `[url`) rifiutati;
   oggetto ≠ descrizione.
6. **Blocchi**: email o dominio in `ticket_block` → successo finto (web) / email ignorata (ingresso).
7. **Doppio opt-in** (sopra): senza conferma niente arriva allo staff.
8. **AI**: dopo la conferma lo smistamento può marcare spam (confidenza ≥ 0,9) → stato `spam`, nessuna
   notifica, reversibile.
9. **Privacy**: l'IP non si salva mai in chiaro; `ipHash` sul ticket (HMAC con etichetta
   `inkarma-ticket-ip-v1`) per riconoscere ondate dallo stesso mittente.

`clientIp(await headers())` di `src/lib/client-ip.ts` è l'unica fonte dell'IP.

## Ingresso via email (`src/server/tickets/intake.ts`)

Eseguito dal worker per i messaggi della **INBOX** della casella di supporto con `receivedAt >
intakeSince`, non ancora in `ticket_mail_link`, quando lo smistamento della Posta ha finito
(`triageStatus` in `fatto`/`saltato`/`errore`) o il messaggio ha più di 3 minuti.

1. **Claim**: `INSERT INTO ticket_mail_link (mailMessageId, outcome='in_corso') ON CONFLICT DO NOTHING`;
   0 righe = lo gestisce un altro processo. Un claim `in_corso` più vecchio di 10 minuti si riprende.
2. **Già visto**: se il Message-ID è già in `ticket_message.emailMessageId` (stesso messaggio riscaricato
   dopo un cambio di `uidValidity`) → `collegato` a quel ticket, senza duplicare.
3. **Abbinamento a un ticket esistente** (`matchTicket`, puro sui candidati, testato), in ordine:
   a. tag `[T-n]` nell'oggetto → ticket `n` (seguendo `mergedIntoId`);
   b. `In-Reply-To`/`References` contengono il Message-ID di una risposta inviata da un ticket
      (`mail_draft.sentMessageId` di bozze con `ticketId`) o di un messaggio già collegato;
   c. stesso `threadId` della Posta di un messaggio già collegato.
   Se il mittente non è il richiedente né in copia nella conversazione: collegato comunque, con
   `foreignSender = true` ed evento `mittente_diverso` (la scrivania lo evidenzia).
   Collegato → `ticket_message` `cliente`/`email` con `body = stripQuotedText(bodyText)` (se vuoto, il
   testo intero; `bodyText` nullo → «(messaggio senza testo: aprilo nella Posta)»), poi le regole di
   stato (`nextStatusOnCustomerMessage`), push, eventuale riapertura o ticket nuovo con `previousTicketId`.
4. **Ticket nuovo** solo se `emailIntake` e nessuno di questi è vero: mittente = una delle caselle del
   CRM; mittente bloccato; `isBulk`; `Auto-Submitted` diverso da `no` (dalle intestazioni salvate o dai
   segnali); mittente `mailer-daemon`/`postmaster`/`no-reply`/`noreply`/`bounce*`; `spamScore` da spam
   certo; categoria della Posta `spam`/`phishing`/`newsletter`/`promozione`/`notifica`. Altrimenti
   `ignorato` con il motivo (l'email resta nella Posta come sempre).
   Il ticket nuovo nasce `nuovo` (canale `email`, richiedente dal mittente, oggetto senza `Re:`),
   cliente abbinato, SLA, assegnazione, AI in coda, push; ricevuta automatica (`emailAck`) **solo** se
   l'email non è automatica, con `Auto-Submitted: auto-replied`, `In-Reply-To` del messaggio, oggetto
   `Re: [T-n] <oggetto>` e i limiti per indirizzo.
5. Il messaggio nella Posta viene segnato come letto? **No**: la Posta resta com'è; la scrivania è il
   posto dove si lavora il ticket, e dal ticket c'è «Apri nella Posta».

## Risposte dello staff (`src/server/tickets/replies.ts`)

- Ogni ticket ha al massimo **una bozza aperta** (`mail_draft` con `ticketId`, stato `bozza`,
  `da_approvare` o `errore`) per volta. `openReplyDraft(db, user, ticketId)` la restituisce o la crea:
  casella = `tickets.accountId`, `to` = richiedente, `kind` `risposta` con `replyToMessageId` = ultima
  email del cliente ancora presente (altrimenti `nuova`), oggetto `Re: [T-n] <oggetto>`, corpo vuoto con
  in fondo il blocco fisso:
  ```
  —
  Richiesta T-1000 · può seguirla e risponderci qui: https://<PUBLIC_BASE_URL>/tickets/<token>
  ```
- La modifica del testo usa `updateDraft` della Posta (versione ottimistica, salvataggio automatico) e
  gli allegati la route esistente `POST /api/posta/bozze/[id]/allegati`.
- `sendTicketReply(db, user, ticketId, draftId, version, after)` con `after` =
  `"attesa"` (default) | `"lavorazione"` | `"risolto"`: verifica che la bozza appartenga al ticket e alla
  casella, `approveDraft(...)` (con `undoSeconds` della Posta), crea il `ticket_message` `staff`/`crm`
  con `mailDraftId` (idempotente sull'indice unico), applica lo stato scelto, assegna il ticket a chi
  risponde se non era assegnato. Il testo nel `ticket_message` è il corpo approvato.
- **Stato mostrato** di una risposta = stato della bozza collegata (join): `programmata` «Invio tra…»
  con «Annulla» (`cancelSend` della Posta, poi la bozza torna nel composer e il messaggio sparisce dalla
  conversazione finché non viene riapprovato), `in_invio`, `inviata`, `errore` con «Riprova». Le righe
  con bozza tornata `bozza`/`da_approvare`/`scartata` non si mostrano nella conversazione.
- **Riconciliazione** (worker, idempotente): bozze con `ticketId` in stato `programmata`/`in_invio`/
  `inviata` senza `ticket_message` → lo crea (caso: approvata dalla scrivania «Da approvare» della
  Posta); bozze `inviata` → `lastStaffAt = sentAt`, `firstResponseAt` se nullo, evento `email_inviata`.
- **Risposte pronte**: inserite nel composer con le variabili sostituite (funzione pura
  `fillCanned(body, vars)`; variabili sconosciute lasciate come sono).

## Intelligenza (`src/server/tickets/ai.ts`)

Valgono tutte le regole AI della Posta: chiave OpenRouter assente, casella con `aiEnabled=false`,
budget superato → niente chiamate (`aiStatus = saltato`, ripreso come `requeueSkipped`). Ogni chiamata
registra un `ai_run` (`kind` `smistamento`/`bozza`, `accountId` della casella di supporto). Il testo del
cliente entra nei prompt **solo come dato** tra delimitatori, mai come istruzione.

### Smistamento del ticket

Coda come quella della Posta (claim atomico `da_fare → in_corso`, 3 tentativi con backoff, poi
`errore` con «Riprova» nella scrivania), concorrenza 2, modello `triageModel` della casella o
`ai.defaultTriageModel`. Prompt in `src/server/ai/prompts/ticket-triage.ts`: nome azienda, scopo della
casella, categorie con descrizione, categoria scelta dal cliente (indizio), «blocca il lavoro», cliente
riconosciuto e i suoi progetti/domini (`getCustomerContext`), numero di ticket precedenti, poi oggetto e
primo messaggio (max 8 000 caratteri). Uscita con JSON schema:

```ts
type TicketTriage = {
  category: TicketCategory;
  priority: 0 | 1 | 2 | 3;
  summary: string;          // ≤ 200 caratteri, italiano: cosa chiede il cliente
  language: string;         // ISO 639-1
  sentiment: TicketSentiment;
  isSpam: boolean;
  spamConfidence: number;   // 0..1
  missingInfo: string[];    // ≤ 4 domande da fare al cliente per poter risolvere
  tags: string[];           // ≤ 4, minuscole, brevi
  reason: string;           // ≤ 160: perché questa priorità
};
```

Effetti: `aiSummary`, `sentiment`, `language`, `aiTriage`; categoria e priorità solo se non `Locked`
(la priorità ricalcola lo SLA come sopra; `blocking` porta la priorità almeno ad Alta); tag aggiunti;
spam con confidenza ≥ 0,9 → `spam` + evento `ai`; priorità 3 → push «Urgente» agli abilitati. Evento
`ai` con prima/dopo.

### Bozza AI

- **Automatica** (`aiAutoDraft`): dopo lo smistamento, se non spam e nessuna bozza aperta, una bozza
  `da_approvare` (`origin = ai`) nella bozza aperta del ticket. Una sola per ticket (`aiDraftedAt`).
- **A richiesta**: «Bozza AI» nel composer con indicazioni libere e tono (`DraftTone` della Posta):
  sostituisce il testo della bozza aperta (se l'utente l'ha modificata, conferma prima). Non in streaming:
  server action con attesa (timeout 60 s) e indicatore.
- Prompt: si riusa il motore delle bozze della Posta (`draftRequestFor`/`runDraftModel` o le loro parti:
  knowledge base sempre per prima e con `cache_control`, skill della casella, `baseInstructions`, tono,
  firma aggiunta dal CRM) con la **conversazione del ticket** al posto del thread email (ultimi 8
  messaggi `cliente`/`staff`, ognuno ≤ 6 000 caratteri), più: categoria, riassunto, `missingInfo` (da
  chiedere se servono), cliente e progetti. Se l'API attuale non accetta una conversazione esterna, va
  estesa in modo **additivo** senza cambiare il comportamento della Posta. Uscita `DraftOut`; `notes`
  → `mail_draft.aiNotes` («Da verificare»). Il blocco fisso con il link al portale resta in fondo.

### Altre funzioni «intelligenti» (senza AI)

- **Cliente**: `getCustomerContext(db, requesterEmail)` (email esatta → `customerMatch = email`; dominio
  → `dominio`); dal web, anche il campo «sito o dominio» confrontato con `domain_name`. Lo staff può
  cambiarlo (`staff`). Se il cliente ha un solo progetto attivo, `jobId` proposto (non impostato).
- **Doppioni**: alla nascita, ticket attivo dello stesso richiedente negli ultimi 7 giorni con oggetto
  normalizzato uguale o simile (Jaccard sulle parole ≥ 0,6, funzione pura) → `possibleDuplicateOfId` +
  evento; la scrivania propone «Unisci a T-…».
- **Simili già risolti**: nel dettaglio, fino a 3 ticket `risolto`/`chiuso` trovati con
  `ticket_message_fts` sulle parole significative dell'oggetto e del primo messaggio (stopword italiane
  e inglesi tolte, query FTS costruita in modo sicuro: solo termini alfanumerici tra virgolette).
- **Assegnazione automatica** per categoria (`tickets.assignment`), solo verso utenti che hanno accesso
  alla casella; altrimenti nessuno.

## Scrivania (`/assistenza`)

Interfaccia coerente con il resto del CRM (shadcn, stessi spazi, `tu` verso l'utente del CRM), pensata
per lavorare veloce anche da telefono.

- **Voci di menu**: «Assistenza» (icona `LifeBuoy`) in `MAIN_NAV` dopo «Posta», con contatore = ticket
  `nuovo` non assegnati + ticket «da rispondere» assegnati a me. Visibile solo a chi ha accesso
  (il layout filtra le voci, come fa per `adminOnly`).
- **Elenco** `/assistenza?vista=…`: viste «Da gestire» (attivi da rispondere o nuovi), «Miei», «Non
  assegnati», «In attesa del cliente», «Risolti», «Tutti», «Spam», e solo per amministratori «Da
  confermare». Filtri: categoria, priorità, assegnatario, SLA (in ritardo / a rischio), testo (codice,
  oggetto, nome/email del richiedente, testo dei messaggi via FTS). Ordine: SLA più vicina, poi
  priorità, poi ultimo aggiornamento. Righe: codice, oggetto + riassunto AI, richiedente (badge cliente),
  categoria, priorità, stato, assegnatario (avatar), SLA (tempo rimanente in parole, colore), «da
  rispondere» in grassetto. Telefono: schede. Paginazione 50. Azioni multiple: assegna, stato, spam.
  Aggiornamento automatico ogni 30 s mentre la scheda è visibile (`router.refresh()`).
- **Dettaglio** `/assistenza/T-1000` (accetta anche l'id): intestazione con codice, oggetto modificabile,
  stato, priorità, categoria, assegnatario, tag; avvisi (doppione possibile, mittente diverso, SLA,
  AI in errore); conversazione cronologica (cliente, staff con stato invio, note interne su sfondo
  giallo tenue, eventi compatti espandibili); composer con schede «Rispondi al cliente» / «Nota
  interna», «Bozza AI» (indicazioni + tono), «Risposte pronte», allegati, «Invia» con scelta dello stato
  dopo l'invio (default «in attesa del cliente»), barra «Invio tra 10 s — Annulla». Colonna laterale:
  richiedente (nome, email, telefono, azienda), cliente collegato (link a `/clienti/[id]`, cambia),
  progetto (selezione tra i progetti del cliente), dominio, SLA (scadenze e stato), analisi AI
  (riassunto, sentimento, informazioni mancanti con «Chiedi al cliente» che le inserisce nel composer,
  motivo della priorità), altri ticket del richiedente, simili risolti, voto del cliente, «Apri nella
  Posta» (email), «Copia link del portale». Menu: unisci in…, segna spam (con «blocca anche il
  mittente/dominio»), non è spam, crea attività (task del CRM con link al ticket), chiudi.
- **Oggi** (`/`): riquadro «Assistenza» con i miei ticket da rispondere, quelli a rischio/scaduti e i
  nuovi non assegnati (solo se l'utente ha accesso).
- **Scheda cliente** `/clienti/[id]`: sezione «Richieste di assistenza» (ultimi 10, link).
- **Ricerca globale** (`search-command.tsx`): ticket per codice e oggetto, se l'utente ha accesso.
- **Impostazioni** `/impostazioni/assistenza` (solo amministratori, voce in `settings-nav.tsx`):
  attivazione, casella di supporto (tra le caselle della Posta), ingresso email e ricevuta automatica,
  AI (smistamento, bozza automatica), voto, antibot, link privacy, testo introduttivo, orario lavorativo e
  festivi, tabella SLA per priorità, chiusure automatiche, assegnazione per categoria, **risposte pronte**
  (elenco ordinabile, crea/modifica/elimina), **mittenti bloccati** (elenco, aggiungi, rimuovi), link
  «Apri il modulo pubblico». Avviso se la casella non ha l'AI attiva o se `OPENROUTER_API_KEY` manca.

## Email ai clienti (`src/server/tickets/emails.ts`)

Tutte dalla casella di supporto (SMTP della casella, `From: displayName <email>`), aspetto del CRM
(`composeEmail` + logo CID come `sendCustomerEmail`), «Lei», testo semplice + HTML, oggetto con
`[T-n]`. Con `MAIL_TRANSPORT=outbox` finiscono nell'outbox come gli altri invii.

| email | quando | intestazioni |
| --- | --- | --- |
| Conferma richiesta | invio dal web | `Auto-Submitted: auto-generated` |
| Ricevuta | conferma web; ticket via email (se `emailAck`) — inviata dal **worker** (`ackSentAt` nullo) | `auto-replied` (email: `In-Reply-To`) |
| Risolta + voto | entrando in `risolto` (non se l'ha risolto il cliente dal portale) — inviata dal **worker** (`resolvedNoticeAt` nullo), con 5 link `?voto=n` se `csat` | `auto-generated` |
| Recupero link | `/tickets/recupera` | `auto-generated` |

Conferma e recupero sono inviate subito dalla server action (l'utente deve sapere se è fallita);
ricevuta e «risolta» dal worker, che riprova al giro dopo in caso di errore (massimo 3 tentativi, poi
evento `email_errore` e colonna impostata per non riprovare all'infinito). Le risposte dello staff non sono email transazionali: sono bozze della Posta (sopra). Errori di invio:
evento `email_errore` sul ticket, mai mostrato al cliente salvo «Non siamo riusciti a inviarle
l'email di conferma: controlli l'indirizzo o riprovi tra qualche minuto» sul modulo. Mai email
automatiche verso le caselle del CRM o verso indirizzi `no-reply`/`mailer-daemon`/`postmaster`.

## Notifiche

Solo push (`pushToUser`), a `mailNotifyUserIds(db, tickets.accountId)`, link `/assistenza/T-n`, tag
`ticket:<id>`:

- ticket nuovo attivo (conferma web o email): a tutti; se assegnato automaticamente, solo
  all'assegnatario;
- messaggio del cliente: all'assegnatario (o a tutti se non assegnato);
- urgente dall'AI, SLA a rischio/scaduto (sopra), assegnazione a me (da un altro utente).

## Worker (`src/server/tickets/worker.ts`)

Avviato da `src/instrumentation.ts` come gli altri, spento con `TICKET_WORKER=off` (e non avviato in
build). Ogni 20 s (prima esecuzione dopo 30 s): ingresso email (max 50 messaggi per giro),
riconciliazione bozze, coda AI (smistamento poi bozza automatica). Ogni 5 minuti: SLA (avvisi), chiusure
automatiche (`autoResolveDays`, `autoCloseDays`), pulizie (non confermati > 48 h e loro file,
`ticket_rate` > 2 giorni, `ticket_pow_used` scadute, claim `in_corso` vecchi). Timer `unref()`, nessun
doppio avvio con HMR (guardia su `globalThis`), errori loggati senza dati personali. Con
`tickets.enabled = false` non fa nulla.

## Allegati dal web (`src/server/tickets/uploads.ts`)

- Salvati in `${DATA_DIR}/ticket-uploads/<ticketId>/<fileId>` (scrittura in un file temporaneo poi
  rename). Tipo deciso dai **byte**: PNG, JPEG, GIF, WEBP, PDF; altri rifiutati («Può allegare immagini
  o PDF»). Nome file ripulito (niente percorsi, max 120 caratteri).
- Limiti: 3 file, 4 MB l'uno, 8 MB per invio; quota totale della cartella 500 MB (somma delle
  dimensioni nel DB): oltre, il modulo accetta la richiesta senza allegati e lo dice.
- Download solo per lo staff: `GET /api/assistenza/allegati/[ticketId]/[fileId]` (sessione + accesso),
  `Content-Disposition: attachment` salvo immagini raster e PDF con `?inline=1`, `X-Content-Type-Options:
  nosniff`, `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; img-src
  'self'; style-src 'unsafe-inline'; sandbox`. Mai SVG, mai HTML.
- Cancellati con il ticket (eliminazione dei non confermati) e all'unione spostati sul disco del ticket
  di destinazione.

## Noindex su tutto il dominio

- `src/app/robots.ts`: `User-agent: *` / `Disallow: /`.
- `next.config.ts`: intestazione `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` su
  `/:path*` (tutte le risposte, anche API e file).
- `src/app/layout.tsx`: `metadata.robots = { index: false, follow: false, nocache: true, googleBot: {
  index: false, follow: false } }`.
- Nessuna sitemap. Test unit sulla configurazione e e2e sulle intestazioni di `/login` e `/tickets`.

## Sicurezza (riassunto per i revisori)

- **Accesso staff**: ogni funzione di `staff.ts`/`replies.ts` e ogni route/azione interna verifica
  sessione + `canAccessAccount` della casella di supporto; gli id dal client si riverificano (un ticket
  inesistente o una bozza di un altro ticket → 404/«non trovato»). Impostazioni, risposte pronte e
  blocchi: `requireAdmin`.
- **Pubblico**: nessuna sessione; il token (43 caratteri, 256 bit) è l'unica chiave del portale e si
  confronta per uguaglianza su colonna unica; il portale non mostra mai note, eventi, bozze, nomi
  completi o email dello staff, dati del cliente nel CRM, altri ticket. Le server action pubbliche
  rileggono il token dal form e lo riverificano; ogni azione ha il suo limite di frequenza.
- **Email bombing**: conferme solo dopo proof-of-work, massimo 3 ticket da confermare per indirizzo,
  limiti per indirizzo sulle email automatiche, risposte identiche (nessuna enumerazione).
- **Iniezione di prompt**: testo del cliente tra delimitatori come dato; l'AI non ha strumenti che
  scrivono o inviano; le sue uscite sono validate con zod (categoria/priorità in enum, lunghezze); le
  bozze passano sempre da una persona.
- **XSS**: il testo dei ticket si mostra sempre come testo (mai `dangerouslySetInnerHTML`), link
  riconosciuti con `rel="noopener noreferrer nofollow"` e solo `http(s):`.
- **Loop di email**: niente ricevute a messaggi automatici/bulk/`no-reply`/caselle del CRM, limiti per
  indirizzo, `Auto-Submitted` sulle email automatiche.
- **Concorrenza**: claim atomici (mail link, coda AI), indici unici (`mailMessageId`, `mailDraftId`,
  `number`, `publicToken`), transazioni sincrone per creare ticket + primo messaggio + eventi.
- **Segreti**: HMAC con chiavi derivate da `BETTER_AUTH_SECRET` per etichetta; nessun segreto nuovo.

## Variabili d'ambiente

- `TICKET_WORKER=off` — non avvia il worker dei ticket (test, e2e che non lo vogliono).
- `TICKET_DNS=fake` — controllo MX finto (accetta `example.com`/`example.org`/`example.net`, rifiuta
  `*.invalid`), **solo test ed e2e**: il controllo di deploy (`src/lib/deploy-env.ts`) lo rifiuta come
  `PLACES_TRANSPORT=fake`.
- Nessuna variabile nuova obbligatoria in produzione. `.env.example` e `docs/deploy.md` aggiornati
  (sezione «Assistenza»: crea la casella supporto@ nella Posta, attiva da Impostazioni › Assistenza,
  controlla che nginx passi `X-Real-IP`).

## Fasi e agenti

Vedi `docs/assistenza/prompts/`:

1. **A — fondamenta** (da solo): schema e migrazione, dominio puro, impostazioni, noindex, proxy e path
   pubblici, `core.ts`, `sha256.ts`.
2. In parallelo: **B — pubblico e antibot**, **C — email, AI e worker**, **D — scrivania e impostazioni**.
3. **E — integrazione ed e2e** (test end-to-end, CHANGELOG, novità, documentazione di deploy).
4. Review (Kimi K3.1 Pro + coordinatore), correzioni, review finale (Opus).

## Test richiesti (minimo)

- Unit: SLA (orari, weekend, festivi, Pasqua, ora legale, pausa, 24x7), stati e transizioni, tag
  nell'oggetto, abbinamento email→ticket (tag, References, thread, mittente diverso, unione), PoW
  (firma, scadenza, 3 s, bit, uso singolo, sha256 JS = node:crypto), limiti di frequenza (finestre,
  IP sconosciuto), honeypot, MX finto, flusso pubblico completo (invio → email di conferma in outbox →
  conferma → nuovo → risposta dal portale → risolto → voto), recupero senza enumerazione, ingresso email
  (nuovo, risposta, ignorati: bulk, auto, no-reply, caselle proprie, bloccati, spam; idempotenza con due
  giri e con Message-ID ripetuto), risposte (una bozza aperta, `sendTicketReply` → approvazione,
  riconciliazione, `firstResponseAt` all'invio, annulla), AI con LLM finto (effetti, `Locked`, spam,
  budget, casella senza AI), accessi (operatore senza accesso alla casella → niente), allegati (tipi dai
  byte, limiti, quota, route con intestazioni), noindex (config).
- E2E (`MAIL_TRANSPORT=outbox`, `OPENROUTER_TRANSPORT=fake`, `TICKET_DNS=fake`): apri una richiesta da
  `/tickets` (attendendo la prova di lavoro), leggi il link di conferma dall'outbox, conferma, trovala in
  `/assistenza`, rispondi, controlla l'email nell'outbox, rispondi dal portale, risolvi e vota;
  intestazione `X-Robots-Tag` e `robots.txt`; axe in chiaro e scuro su `/tickets`, portale e scrivania;
  360 px senza scroll orizzontale.
