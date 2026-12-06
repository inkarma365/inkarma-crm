# Progetti dell'agenzia ed email transazionali — design

Stato: approvato dal titolare il 2026-12-06 («Email + jobs as projects»).

Il CRM nasce da `dataflow-crm`, un gestionale di laboratorio (recupero dati e riparazioni): le «pratiche»
sono dispositivi lasciati in custodia, con seriali, password del dispositivo, accessori, etichette e
ricevuta di presa in carico. inKarma è una web agency: lavora per **progetti** (siti, e-commerce,
marketing, grafica) e non riceve oggetti fisici. Questo design converte le pratiche in progetti e
riscrive tutte le email ai clienti e al team per l'agenzia, con un layout HTML coerente.

**Il CRM non è mai stato pubblicato** (nessun database di produzione): niente compatibilità con link,
codici o dati vecchi. Una sola migrazione nuova porta lo schema al nuovo modello.

## Scelte

### Nomi interni

- Tabelle, colonne e moduli restano in inglese e conservano i nomi attuali dove il significato tiene:
  `job` (= progetto), `jobId`, `jobs.ts`, `job-page.ts`, `statusEvent`… Rinominare il codice non dà
  nulla all'utente e moltiplica i conflitti tra agenti.
- **Interfaccia ed email: sempre «progetto»**, mai «pratica», «dispositivo», «riparazione»,
  «recupero dati», «ritiro», «riconsegna», «custodia», «seriale».

### Linee di lavoro (ex workspace rd/re)

`src/domain/catalog.ts`:

| chiave | etichetta              | prefisso codice | colore CSS          |
| ------ | ---------------------- | --------------- | ------------------- |
| `web`  | Siti ed e-commerce     | `WEB`           | `--ws-web` (blu)    |
| `mkt`  | Marketing e grafica    | `MKT`           | `--ws-mkt` (viola)  |

Codice progetto: `WEB-2026-0001` (stessa sequenza `job:<PREFIX>:<anno>`). Route: `/w/web`, `/w/mkt`
(liste), `/w/<ws>/nuova` (nuovo progetto). **La pagina del progetto passa da `/pratiche/<id>` a
`/progetti/<id>`**: un solo helper `projectHref(id)` in `src/domain/paths.ts` (nuovo) costruisce il
percorso, usato da server, email, ICS, ricerca e componenti; `/pratiche` non esiste più. Il tipo `Workspace` diventa `"web" | "mkt"`
ovunque (job, event, assignment_rule, conditions, calendario).

### Tipi di progetto (ex DEVICE_TYPES + SYMPTOMS)

`PROJECT_TYPES: Record<Workspace, { key; label }[]>`, salvato in `job.category` (colonna già esistente,
oggi inutilizzata), obbligatorio alla creazione:

- `web`: `sito_vetrina` Sito vetrina · `ecommerce` E-commerce · `landing` Landing page ·
  `restyling` Restyling sito · `webapp` Web app / gestionale · `manutenzione` Manutenzione e assistenza ·
  `altro` Altro
- `mkt`: `seo` SEO · `social` Social media · `adv` Campagne ADV · `branding` Logo e brand identity ·
  `grafica` Grafica e stampa · `contenuti` Testi e contenuti · `altro` Altro

`projectTypeLabel(ws, key)` restituisce l'etichetta (chiave sconosciuta → la chiave stessa).

### Stati del progetto

`src/domain/status.ts` (chiavi nuove, stesso ordine di visualizzazione):

| chiave             | etichetta          | successivo suggerito | note |
| ------------------ | ------------------ | -------------------- | ---- |
| `brief`            | Brief ricevuto     | `analisi`            | stato iniziale |
| `analisi`          | In analisi         | `proposta_inviata`   | |
| `proposta_inviata` | Proposta inviata   | `approvato`          | attesa cliente; ex `preventivo_inviato`, solo dal dialogo del preventivo |
| `approvato`        | Approvato          | `in_sviluppo`        | solo dalla risposta al preventivo |
| `rifiutato`        | Rifiutato          | `chiuso`             | solo dalla risposta al preventivo |
| `in_sviluppo`      | In sviluppo        | `in_revisione`       | |
| `in_revisione`     | In revisione       | `online`             | attesa cliente (verifica/feedback); si può tornare a `in_sviluppo` |
| `online`           | Online / consegnato| `chiuso`             | |
| `chiuso`           | Chiuso             | —                    | terminale |
| `annullato`        | Annullato          | —                    | terminale |

- `isTerminal`: `chiuso`, `annullato`.
- `WAITING_STATUSES` (in attesa del cliente, priority.ts): `proposta_inviata`, `in_revisione`.
- Ogni riferimento letterale alle chiavi vecchie (`manualStatusError`, liste TERMINAL, SQL grezzo in
  `listCustomers`, `EMAIL_STATUSES`, test) passa alle nuove. `grep -rn "preso_in_carico\|in_diagnosi\|preventivo_inviato\|in_lavorazione\|\"pronto\"\|riconsegnato" src tests`
  deve restituire zero righe alla fine.

### Dati del progetto

Nuove colonne su `job`:

- `title text NOT NULL` — nome del progetto («Nuovo sito Rossi Arredamenti»), max 120, obbligatorio;
- `deadline text` — consegna prevista, giorno di Roma `YYYY-MM-DD`, facoltativo;
- `domainId text REFERENCES domain_name(id) ON DELETE SET NULL` — dominio del cliente collegato,
  facoltativo; il server rifiuta un dominio di un altro cliente («Il dominio non appartiene a questo
  cliente»). Spostare il progetto a un altro cliente azzera `domainId`.

Restano: `code`, `workspace`, `customerId`, `status`, `urgency` (etichette: Normale / Alta /
Urgente — chiavi invariate), `category` (= tipo), `description` (= brief: obiettivi e richieste,
obbligatorio), `linkedJobId` («Progetto collegato», es. manutenzione dopo un sito), `publicToken`,
firma, preventivo, `createdById`, date.

**Eliminati** (schema, codice, UI, test): tabelle `device`, `job_device`, `secret_reveal`; colonne
`symptoms`, `priorityData`, `secretEnc`, `destinationMedia`, `accessories`, `visualCondition`,
`intakeMode`, `tracking`; sequenza `device:DF`; `src/domain/serial.ts`, `src/server/devices.ts`,
`revealSecret` in `src/server/secrets.ts` (il file resta: `getSecretsKey` serve alle condivisioni file), `/api/devices/check`,
`/api/jobs/[id]/labels`, `src/pdf/labels.tsx`, `label-grid.ts`, componenti `device-fields`,
`serial-field`, `symptom-chips`, `recovery-fields`, `devices.tsx`, `secret-reveal.tsx`;
impostazioni `custodyDays` e `workCopyDays` (e i loro campi in Impostazioni). `staleDays` resta
(«Progetti fermi da N giorni»). La chiave di cifratura usata dal segreto resta se serve ad altro
(condivisioni file): verificare prima di togliere variabili d'ambiente.

`assignment_rule`: la colonna `deviceType` diventa `projectType` (stessa semantica: vuota = tutti).
`category` delle regole oggi è il sintomo: eliminata (la regola vale per linea + tipo + urgenza).

Migrazione: `npx drizzle-kit generate --name progetti_agenzia` dopo aver cambiato `src/db/schema.ts`,
poi controllare l'SQL generato (SQLite ricrea le tabelle: verificare che indici e FK ci siano). Nessun
UPDATE di dati (database vuoti), ma la migrazione deve applicarsi su un database creato dalle due
precedenti (test: `createTestDb`).

### Documenti e firma

- **Ricevuta di presa in carico → «Scheda progetto»** (`/api/jobs/[id]/receipt` resta come route,
  PDF `src/pdf/receipt.tsx` riscritto): intestazione azienda, codice, cliente, titolo, linea e tipo,
  brief, consegna prevista, dominio, preventivo se c'è, condizioni della linea, spazio firma (o firma
  acquisita), QR alla pagina pubblica `/s/<token>`. Niente dispositivi, accessori, custodia.
- **Etichette:** eliminate.
- **Firma:** resta il flusso «firma sul tablet» e «link di firma via email» (`/firma/<token>`): il
  cliente firma la scheda progetto e accetta le condizioni della linea.
- **Condizioni** `conditions: { web, mkt }`: testo nuovo da agenzia (BOZZA da far verificare a un
  legale): oggetto e fasi, proposta e approvazione, revisioni incluse, materiali forniti dal cliente
  (testi, immagini, accessi) e responsabilità sui contenuti, tempi, pagamenti, proprietà intellettuale
  e consegna dei sorgenti, hosting/domini e rinnovi (rimando ai promemoria), manutenzione, recesso,
  foro (Ferrara resta finché il titolare non lo cambia), privacy con titolare = `{{ragioneSociale}}`
  se esiste il segnaposto, altrimenti testo neutro «il titolare del trattamento indicato in
  intestazione». Il file nuovo `src/domain/default-conditions.ts` esporta `CONDITIONS_WEB` e
  `CONDITIONS_MKT`.

### Pagina pubblica `/s/<token>`

Stessa route. Mostra: logo/nome inKarma, codice e titolo, stato con la barra delle fasi (le fasi
`brief → analisi → proposta → sviluppo → revisione → online`), consegna prevista, preventivo da
approvare o rifiutare (flusso esistente), contatti azienda. Niente dispositivi né ritiro.

### Email: modulo unico e layout HTML

Nuovo `src/server/email/`:

- `layout.ts` — `renderEmail(input: EmailContent, brand: Brand): { html: string; text: string }`.
  - `EmailContent = { preheader?: string; body: string; button?: { label: string; url: string };
    footerNote?: string }`. `body` è il testo semplice già renderizzato (segnaposto sostituiti).
  - HTML: tabella centrata 600 px, CSS solo inline, sfondo chiaro, intestazione con il nome
    dell'azienda (testo, nessuna immagine remota), paragrafi dai blocchi separati da riga vuota, a capo
    singoli → `<br>`, URL `http(s)://` resi link, tutto il resto escapato. Bottone «bulletproof» (tabella
    con sfondo pieno) se `button` c'è. Piè: ragione sociale, P.IVA, indirizzo, telefono, email, sito
    (solo i campi non vuoti di `settings.company`) + `footerNote`. `<html lang="it">`, `<meta charset>`,
    `color-scheme: light`, preheader nascosto.
  - Testo: `body`, poi `label: url` del bottone se l'URL non compare già nel testo, poi il piè in
    testo (`--` e una riga per campo).
  - Funzione pura, testata con snapshot mirati (escape di `<script>`, link, bottone, campi vuoti).
- `brand.ts` — `brandFromSettings(settings): Brand` (nome, colore principale `#5b2be0`, dati
  azienda).
- `send.ts` — `sendCustomerEmail(deps, { to, bcc?, subject, content, attachments? })` e
  `sendTeamEmail(...)`: costruiscono layout + `deps.mailer.send({ to, subject, text, html, ... })`.
  Tutti i punti di invio passano da qui.
- `catalog.ts` — elenco delle email per l'anteprima e la prova in Impostazioni: `EMAIL_KINDS` con
  `key`, etichetta, destinatario (cliente/team), dati d'esempio e funzione `build(settings, sample)`.

I testi restano **testo semplice con segnaposto** (modificabili in Impostazioni › Messaggi): il layout
li veste. Segnaposto dei progetti: `{{cliente}} {{codice}} {{progetto}} {{tipo}} {{linea}}
{{link}} {{azienda}} {{importo}} {{preventivo}} {{stato}} {{consegna}}`. `{{dispositivo}}` sparisce
(un template salvato che lo usa viene rifiutato in validazione con un messaggio chiaro).

Le 8 email, tutte riscritte con tono da agenzia (cordiale, «Lei», breve, una sola azione):

| # | email | dove | bottone |
| - | ----- | ---- | ------- |
| 1 | cambio stato (10 template, `settings.templates`) | `server/status.ts` | «Segui il progetto» → `/s/<token>` |
| 2 | proposta/preventivo (`settings.quoteTemplate`) | `server/quote.ts` | «Vedi e approva la proposta» |
| 3 | scheda progetto in PDF (ex ricevuta) | `server/receipt-email.ts` | «Segui il progetto» |
| 4 | link per la firma | `server/signature.ts` | «Firma la scheda progetto» |
| 5 | notifica al team | `server/notify.ts` | «Apri nel CRM» |
| 6 | promemoria di rinnovo (`settings.renewals`) | `server/renewal-reminders.ts` | — (contatti nel piè) |
| 7 | prova promemoria | idem | — |
| 8 | file condivisi | `server/files/shares.ts` `buildShareEmail` | «Scarica i file» |

`emailEnabled` predefinito: `true` per brief, proposta_inviata (dal dialogo preventivo), in_sviluppo,
in_revisione, online, chiuso, annullato; `false` per analisi, approvato, rifiutato (il cliente ha
appena risposto lui). Ogni template ha anche il testo WhatsApp.

**Impostazioni › Messaggi**: per ogni template un'anteprima HTML (iframe `srcDoc`, sandbox senza
script) con i dati d'esempio e il pulsante «Invia una prova a me» (all'email dell'utente collegato,
oggetto con prefisso `[Prova] `). Stessa cosa per proposta, scheda, firma, notifica, file condivisi
(non modificabili: solo anteprima e prova). Il promemoria di rinnovo ha già la sua prova: passa al
nuovo layout.

### Notifiche e marchio

- Piè delle notifiche al team: «Notifica automatica del CRM inKarma».
- Restanti «Dataflow»: barra laterale, manifest PWA (`name`/`short_name` «inKarma CRM»), scorciatoie
  PWA (Nuovo progetto web / marketing), pagina offline, PRODID ICS `-//inKarma//CRM//IT`, login,
  titolo HTML, prompt d'installazione, user agent di Places. Obiettivo:
  `grep -rIi "dataflow\|data-flow" src tests public` → zero righe (le uscite già esistenti di
  `news.ts` incluse: il CRM non è mai stato pubblicato, si possono correggere senza rinumerarle).
- Navigazione principale: Oggi · Progetti web · Marketing · Calendario (+ le voci esistenti Clienti,
  Domini, Rinnovi, File).

## Agenti e proprietà dei file

Esecuzione in tre fasi. In ogni fase un agente tocca **solo** i file che possiede; se gli serve una
modifica altrove la scrive nel suo rapporto finale.

1. **A — Modello e server** (Sonnet). Da solo, prima di tutti.
2. In parallelo, dopo A:
   - **B — Interfaccia dei progetti** (Sonnet);
   - **C — Email** (Sonnet);
   - **D — Documenti, condizioni, marchio** (gpt-6.1-terra, ragionamento alto).
3. Integrazione e verifica (coordinatore): tsc, eslint, vitest, build, e2e desktop, CHANGELOG, novità.

I prompt sono in `prompts/`. Nessun agente esegue `npm run build` o Playwright: girano in parallelo
sulla stessa cartella e il server e2e cancella i dati. Lo fa il coordinatore alla fine.
