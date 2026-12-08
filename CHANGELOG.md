# Changelog tecnico

Per chi sviluppa il CRM, persone e agenti: cosa è cambiato, dove, con quali migrazioni e con quali
trappole. Le novità per chi **usa** il CRM, in parole semplici, stanno in
[src/domain/news.ts](src/domain/news.ts) (finestra «Novità» e pagina `/novita`).

Regole:

- ogni modifica va in cima, sotto «Non ancora pubblicato», con lo SHA quando c'è;
- al deploy la sezione prende la data di pubblicazione;
- se la modifica si vede usando il CRM, aggiungi anche la novità in `src/domain/news.ts`;
- il repository è pubblico: niente indirizzi, utenti o segreti del server.

## Non ancora pubblicato

### Servizi aggiuntivi, pagamenti, solleciti e registro email

Progetto: [docs/servizi-aggiuntivi/design.md](docs/servizi-aggiuntivi/design.md).
Commit: `938fe82` schema, `9fd2ed5` registro email, `228b27a` aggiuntivi e pagamenti, `4287884` avvisi e solleciti, `596dff1` correzioni dopo la revisione.
Migrazione: `drizzle/20261208130859_servizi_aggiuntivi` (nuova tabella `email_log`; `service` + `parentServiceId`,
`paymentMethod`, `reminderDays`, `renewalAnchorDay`; `renewal_log` + `paymentStatus`, `paymentMethod`, `paidAt`, `paidById`, `paymentNote`).

**Cosa e dove**

- Un servizio aggiuntivo è un `service` con `parentServiceId` (un solo livello, stesso cliente: `checkParent` in
  `src/server/services.ts`). Stato mostrato: `serviceState` (`src/domain/service-state.ts`).
- «Rinnovato» è diventato «Registra rinnovo» (importo, metodo, pagato / da incassare), anche per i domini gestiti.
  `/rinnovi` ha la sezione «Da incassare» con «Segna pagato».
- Preavvisi per singolo servizio; solleciti dopo la scadenza per i soli servizi (`renewal_reminder.leadDays` negativo;
  `currentStage` in `src/server/renewal-reminders.ts`); `{{pagamento}}` con le istruzioni di `settings.payments`.
- Registro delle email automatiche: `withEmailLog` (`src/server/email-log.ts`) avvolge il mailer in `getDeps()`;
  pagina `/email` e riquadro «Ultime email» nella scheda cliente, solo amministratori; il monitor worker cancella le
  righe oltre 365 giorni, ne svuota testo e html oltre 90 e marca «sconosciuta» quelle ferme «in invio» da più
  di un'ora (se l'invio poi finisce, l'esito vero la sovrascrive). La Posta non c'entra.
- Un destinatario `to` rifiutato dal server è un errore (`recipientRefused`), anche se la copia nascosta è partita:
  vale per il registro e per il promemoria, che resta riprovabile.

**Trappole**

- **I solleciti sono spenti finché un amministratore non li accende** (Impostazioni › Rinnovi e avvisi). Riguardano
  solo i servizi che scadono dal giorno dell'accensione (`settings.renewals.overdueFrom`, scritto da
  `saveRenewalsForm`, mai dal client); spegnendo e riaccendendo la data riparte da quel giorno, quindi chi era scaduto
  prima non ne riceve più. Con `overdueFrom` vuoto non parte nulla, anche se `overdueEnabled` è vero.
- Un testo di promemoria già personalizzato e salvato non acquista da solo `{{pagamento}}`: va inserito a mano (l'editor ora lo segnala e ha il pulsante per inserirlo).
- `mailer.send` ora richiede `meta` (tipo e collegamenti): una chiamata nuova senza `meta` non compila, di proposito.
  Il registro non blocca mai un invio.
- Il registro conserva per 90 giorni il testo delle email, compresi i link personali (file, firma, stato progetto).
  Chi accede al database o ai backup li legge. Dopo restano solo oggetto, destinatari ed esito, e non si reinvia.
- Ogni riga si reinvia una volta sola (`email_log.resentAt`, presa in modo atomico): se anche il nuovo tentativo
  fallisce, si reinvia quello.
- I timeout SMTP (`SMTP_TIMEOUTS`) sono di inattività, non un tetto sull'intero invio: restano molto sotto l'ora
  dopo la quale il registro considera interrotto un invio.
- Un promemoria con il cliente rifiutato viene riprovato fino a 3 volte: la copia nascosta aziendale arriva ogni volta.
- Reinviare dal registro non aggiorna l'esito mostrato sul progetto o sulla condivisione di file.
- «Registra rinnovo» su un dominio scrive la scadenza manuale (+1 anno): usarlo solo se il rinnovo presso il registrar
  è già fatto, altrimenti il CRM smette di segnalare quella scadenza.
- `service.renewalAnchorDay` è il giorno del mese che i rinnovi mantengono (31 gen → 28 feb → 31 mar), scritto dal
  server quando la scadenza viene scelta a mano; un aggiuntivo allineato prende quello del principale. È vuoto sulle
  righe esistenti: lì `nextRenewalKey` usa la data di inizio solo se la scadenza corrente segue ancora quella serie.
  Rispetto alla versione pubblicata, una scadenza corretta a mano non torna più al giorno di inizio.
- La cartella della migrazione è stata rigenerata sul ramo: un database locale che aveva applicato la precedente va
  ricreato.
- **Merge:** se nel frattempo entrano altre migrazioni, dopo il rebase eliminare la cartella di questa migrazione e
  rigenerarla con `npm run db:generate -- --name servizi_aggiuntivi` (non fondere gli snapshot a mano), poi `tsc`.

### Logo e favicon ufficiali inKarma

- Logo e favicon ora sono il marchio ufficiale inKarma (`assets/brand/mark.svg`, copia UI in `public/icons/mark.svg`, pubblica): sidebar, barra mobile, `/login`, `/health`, favicon SVG + `favicon.ico`, icone PWA, badge e splash rigenerati da `scripts/render-icons.mjs`. Colori, font e testi invariati.

### Stato dei server: correzioni e nuova grafica

Prompt: [docs/stato-server/prompts/F-redesign.md](docs/stato-server/prompts/F-redesign.md).

- **Trappola Turbopack (CSS Module senza stile):** in produzione `/health` usciva senza stile, con `class="undefined undefined"`.
  La regola `turbopack.rules["*.css"]` di `next.config.ts` (loader `@tailwindcss/turbopack`, `as: "*.css"`) prendeva
  anche `health.module.css` e lo trattava come foglio globale: un CSS Module non esportava più nulla. La chiave ora è
  `"globals.css"` (solo il foglio Tailwind). **Regola per il futuro:** non allargare mai quella chiave a `*.css`; un
  nuovo CSS Module deve restare fuori. Verificato su build di produzione: nessun `undefined` nelle classi, `/login`
  identico a prima (screenshot confrontati), chunk CSS maggiore invariato (169509 byte). Guardia: test e2e in
  `health.spec.ts` (nessun `class*="undefined"`, sfondo della radice `rgb(9, 9, 11)` scuro, `rgb(240, 240, 246)` chiaro).
- **Nuova grafica** (`page.tsx`, `verdict.ts`, `health.module.css`): colonna unica, tema scuro di default come l'area admin
  di LeadSpark (token solo su `.root`, mai su `:root`). Frase d'esito grande, un riquadro «Ultime 24 ore» con le linee
  del tempo di tutti i server impilate sullo stesso asse (un disservizio si vede come striscia verticale; l'ultima
  cella ha un contorno), un riquadro «Server» con una riga per server separata da filetti, legenda dei colori. Unico
  movimento: le celle compaiono da sinistra una volta sola (assente con `prefers-reduced-motion`); chiavi per posizione,
  il refresh automatico non lo ripete. Stato mai solo a colori: parole accanto a ogni colore, testo nascosto «non funziona»
  sui controlli falliti, elenco nascosto dei periodi non operativi (`nonUpRuns` in `src/domain/health.ts`) dopo ogni striscia.
- **Frase d'esito** (`verdictOf`): nessun server; controlli fermi (nessuno ha uno stato e qualcuno è `stale`); in attesa
  dei primi controlli; disservizio; problemi; **«Alcuni servizi non hanno dati recenti»** quando tutti i server con uno
  stato sono operativi ma qualcuno non ha dati (prima dava «Tutti i servizi funzionano»); tutto operativo.
  `PublicHealth.counts` `{ up, degraded, down, unknown }` calcolato lato server (anche nel JSON); `overall` invariato.
- **R1, stato calcolato su giri troppo recenti:** `getPublicHealth` carica anche i `downAfterFailures - 1` giri precedenti
  la finestra di 7 giorni per inizializzare il contatore dei fallimenti consecutivi (poi li scarta): un server giù da più
  di 7 giorni non compare più «con problemi» all'inizio della finestra.
- **R2, «Prova ora» su dati modificati:** `health-editor.tsx` confronta la risposta con la bozza attuale del server
  (via ref); se è cambiata la scarta con un avviso. Test e2e dedicato (la risposta dell'azione è tenuta in sospeso con
  `page.route`).
- Respinto, invariato: il confronto dei giorni al certificato (`Math.floor(x) < 14` equivale a `x < 14`).

### Stato dei server: pagina pubblica `/health`

Prompt: [docs/stato-server/prompts/E-health.md](docs/stato-server/prompts/E-health.md).

- **Pagina pubblica** `/health` (`src/app/health/`, senza accesso per scelta del proprietario; `/health` e
  `/api/health/` in `src/lib/public-paths.ts`; `/api/healthz` invariato): titolo «Stato dei servizi inKarma», banner
  complessivo, una scheda per server (stato con icona e testo, controlli con esito e latenza, giorni al certificato,
  disponibilità 24 h e 7 g, barre da 15 minuti sulle ultime 24 h con `title` e una frase riassuntiva `role="img"`, incidenti
  degli ultimi 7 giorni), `noindex`, `force-dynamic`, `router.refresh()` ogni 60 s (`auto-refresh.tsx`, solo a scheda
  visibile). Stessa grafica dell'area admin di LeadSpark (token shadcn scuri di default, chiari con
  `prefers-color-scheme`, Geist) in `health.module.css`, **limitata alla pagina**: il resto del CRM non cambia.
  Link «health» sotto il modulo di accesso.
- **JSON pubblico** `GET /api/health/status` (`Cache-Control: no-store`): stessi dati della pagina. I dati pubblici
  (`getPublicHealth`) non contengono mai `detail`, errori grezzi né indirizzi risolti; un host scritto come IP non è
  pubblicato (`host: null`). Il `detail` si vede solo all'amministratore con sessione, nel riquadro «Dettagli tecnici»
  della pagina. Cache in memoria di 10 s (`getPublicHealthCached`): la pagina è pubblica.
- **Database:** migrazione `drizzle/20261206083434_stato_server` (`drizzle-kit generate --name stato_server`): tabella
  `health_check` (`id, targetId, checkKey, at, ok, latencyMs, detail, certDaysLeft`), indici `(targetId, checkKey, at)` e
  `(at)`. Una riga per controllo per giro, tutte con lo stesso `at` (inizio dei controlli del server). `targetId` e
  `checkKey` puntano alle impostazioni (nessuna FK). Storico 30 giorni.
- **Impostazioni:** blocco `health` = `{ targets: [], checkEveryMinutes: 2, downAfterFailures: 2, alertUserIds: [],
  alertOnRecovery: true }` (`HealthSettings` in `src/domain/defaults.ts`, zod `healthSettingsSchema` in
  `src/domain/settings-validation.ts`). Server: `{ id, label, host, checks }`, max 20; controlli max 8, ciascuno con
  `id` stabile (è la `checkKey` dello storico; **in più rispetto alla specifica**) e uno tra `https` (`path`,
  `expectStatus?`), `tcp` (`port`, `tls`, `label`), `dns`. `host` solo nome o IP (niente schema, porta, percorso).
  Pagina admin **Impostazioni › Stato server** (`/impostazioni/stato-server`: aggiungi, modifica, togli, riordina
  server e controlli; «Prova ora» esegue i controlli, anche di un server non salvato, e mostra l'esito grezzo senza
  salvare nulla). **Per aggiungere i server** si usa solo questa pagina: niente host nel codice, nei test o nei seed.
- **Controlli** (`src/server/health.ts`, rete iniettabile `HealthNet`; i test non toccano mai la rete): `https` GET con
  timeout 10 s, segue ≤ 3 redirect **solo verso lo stesso host e https** (altrimenti il controllo fallisce), ok se
  stato < 400 (o uguale a `expectStatus`), legge i giorni al certificato; `tcp` connessione (e handshake TLS con
  certificato verificato), sulle porte 25/465/587 pretende il saluto `220`, su 143/993 `* OK`; `dns` risolve A/AAAA
  (indirizzi solo nel `detail`). Timeout 10 s (5 s DNS) per controllo, giri con massimo 5 server
  alla volta: un server lento non ritarda gli altri.
- **Stato** (`src/domain/health.ts`, funzioni pure): *operativo* se tutti i controlli passano; *con problemi* se
  qualcuno fallisce o un certificato scade tra meno di 14 giorni (anche un giro con tutto fallito finché non sono
  `downAfterFailures` di seguito); *non raggiungibile* con tutti i controlli falliti per `downAfterFailures` giri
  consecutivi. Disponibilità = quota di giri **non** «non raggiungibile» (troncata a due decimali). Incidenti = serie
  di giri non operativi, dall'inizio al primo giro operativo.
- **Worker:** passo «stato server» ogni 30 s in `monitor-worker.ts` (rispetta `MONITOR_WORKER=off` e la guardia di
  build); `runHealthTick` esegue il giro solo se è passato `checkEveryMinutes` dall'ultima riga salvata. Guardia
  anti-sovrapposizione in `globalThis.__crmHealthRunning`. Pulizia giornaliera di `health_check` (30 giorni) insieme
  a quella dei controlli dei siti.
- **Avvisi** (come il monitor dei siti, `deps.notify` → push + email del team): «Server non raggiungibile» quando
  entra nello stato *non raggiungibile*, «Server tornato raggiungibile» quando ne esce (se `alertOnRecovery`),
  «Certificato in scadenza» al massimo una volta al giorno per server. Destinatari `health.alertUserIds`, altrimenti
  tutti gli amministratori. Gli avvisi di caduta/ritorno derivano dai giri salvati (non dalla memoria): un riavvio non
  li ripete.
- **Trappole:** `node:sqlite` restituisce `count/sum/min` come `bigint` (convertiti con `Number` in `toRound`); il
  passo del worker ora si sveglia ogni 30 s, quindi `tests/unit/monitor-worker.test.ts` conta i `getDb` senza quelli
  di `runHealthTick`; l'avviso del certificato è deduplicato in memoria (dopo un riavvio può ripetersi una volta);
  la cache pubblica di 10 s fa comparire con un po' di ritardo i dati appena salvati (l'e2e ricarica fino a vederli);
  non esiste SSRF guard sui server (li inserisce un amministratore), ma host con schema/porta/percorso sono rifiutati.
- **Test:** `tests/unit/health-domain.test.ts` (stato, barre, disponibilità, incidenti, validazione delle
  impostazioni), `tests/unit/health.test.ts` (controlli con rete finta, giri, concorrenza, non sovrapposizione, avvisi,
  dati pubblici senza `detail` né IP), `tests/e2e/health.spec.ts` (link dal login, pagina pubblica, aggiunta di un
  server su `127.0.0.1` con «Prova ora», axe in chiaro e scuro).
- **Correzioni dopo la review** (due revisori):
  - migrazione `drizzle/20261206111649_stato_server_indice`: indice `(targetId, at)`; i giri di un server
    (`GROUP BY at`) non scorrono più tutto lo storico a ogni giro e a ogni apertura di `/health` da admin;
  - redirect solo verso stesso host **e stessa porta**;
  - DNS con `dns.promises.Resolver` (timeout proprio, un tentativo) al posto di `dns.lookup`, che non si annulla e
    teneva occupato un thread di libuv (gli stessi di fs e scrypt);
  - stato *non aggiornato* (`stale`, nessuno stato) se l'ultimo giro è più vecchio di 3 periodi (minimo 10 minuti):
    un worker fermo non lascia più «Tutti i servizi funzionano»;
  - l'avviso di ritorno misura tutto il disservizio, dal primo giro fallito dopo l'ultimo con un controllo riuscito
    (prima al massimo 24 h);
  - pagina: barre della linea del tempo nascoste ai lettori di schermo, con una frase riassuntiva per server; sfondo
    `#09090b`/`#ffffff` come il contenuto di LeadSpark (prima i colori della sua barra laterale);
  - editor: controlli riordinabili, errori con il nome del server, esito di «Prova ora» tolto quando il server
    cambia, destinatari in ordine diverso non sono una modifica, focus su «Aggiungi server» dopo un'eliminazione.
  - Accettati: due processi durante un `pm2 reload` possono fare due giri ravvicinati (rischio basso di falso «non
    raggiungibile» con `downAfterFailures=2`); avviso del certificato deduplicato solo in memoria.

### Progetti dell'agenzia ed email transazionali

Design: [docs/progetti-agenzia/DESIGN.md](docs/progetti-agenzia/DESIGN.md); prompt degli agenti e rapporto di A
in `docs/progetti-agenzia/`.

- **Pratiche → progetti.** Nomi interni invariati (`job`, `jobId`, `jobs.ts`…), interfaccia ed email dicono sempre
  «progetto». Linee `web` (Siti ed e-commerce, codice `WEB-AAAA-NNNN`) e `mkt` (Marketing e grafica, `MKT-…`) al posto
  di `rd`/`re` in `job`, `event`, `assignment_rule`, condizioni e calendario. Tipi di progetto in `PROJECT_TYPES`
  (`src/domain/catalog.ts`), salvati in `job.category`. Pagina del progetto: `/progetti/<id>` (helper `projectHref`
  in `src/domain/paths.ts`); `/pratiche` non esiste più.
- **Stati:** `brief → analisi → proposta_inviata → approvato|rifiutato → in_sviluppo → in_revisione → online → chiuso`,
  più `annullato`; terminali `chiuso`/`annullato`; in attesa del cliente `proposta_inviata`/`in_revisione`.
  `PROJECT_PHASES` + `phaseIndex` per la barra delle fasi della pagina pubblica `/s/<token>`.
- **Database:** migrazione `drizzle/20261206075049_progetti_agenzia` (scritta a mano: ricostruisce `job`). Via
  `device`, `job_device`, `secret_reveal` e le colonne `symptoms`, `priorityData`, `secretEnc`, `destinationMedia`,
  `accessories`, `visualCondition`, `intakeMode`, `tracking`; nuove `title` (obbligatoria), `deadline` (giorno di Roma),
  `domainId` (FK `domain_name`, `set null`; il dominio deve essere del cliente, spostare il progetto lo azzera).
  `assignment_rule.deviceType` → `projectType`, tolta `category`. Non compatibile con database precedenti (il CRM non è
  mai stato pubblicato).
- **Tolti:** dispositivi, seriali e `/api/devices/check`, password del dispositivo (`revealSecret`; `getSecretsKey`
  resta per le condivisioni file), etichette (`/api/jobs/[id]/labels`, `src/pdf/labels.tsx`, `label-grid.ts`),
  modalità d'ingresso e tracking, impostazioni `custodyDays`/`workCopyDays` (le chiavi vecchie salvate si ignorano in
  lettura). Bozze del nuovo progetto: `v: 2`, le v1 si scartano.
- **Scheda progetto** (ex ricevuta, `src/pdf/receipt.tsx`, stessa route `/api/jobs/[id]/receipt`): cliente, progetto,
  brief, proposta con esito, condizioni della linea, firme (schermo / online / carta), tagliando con QR alla pagina
  pubblica. Dati da `loadProjectSheetData` (`src/server/documents.ts`). Condizioni nuove da agenzia in
  `src/domain/default-conditions.ts` (BOZZA da far verificare a un legale).
- **Email** (`src/server/email/`): `renderEmail` (layout HTML a tabelle, CSS inline, niente immagini remote, testo
  semplice sempre presente), `brandFromSettings`, `sendCustomerEmail`/`sendTeamEmail`; ci passano tutte le 8 email
  (stati, proposta, scheda progetto, link di firma, notifiche al team, promemoria di rinnovo e loro prova, file
  condivisi). I testi restano testo semplice con segnaposto; il link sta nel pulsante. Segnaposto:
  `{{cliente}} {{codice}} {{progetto}} {{tipo}} {{linea}} {{link}} {{azienda}} {{importo}} {{preventivo}} {{stato}}
  {{consegna}}`; `{{dispositivo}}` è rifiutato in validazione. Testi predefiniti in `src/domain/default-templates.ts`.
- **Impostazioni › Messaggi:** anteprima HTML (iframe `sandbox` senza script) e «Invia una prova a me» per ogni email
  (`impostazioni/messaggi/actions.ts`: `previewEmailAction`, `sendTestEmailAction`; solo admin, max 10 prove per
  utente ogni 10 minuti, in memoria). Oggetto delle prove con prefisso `[Prova] ` (anche la prova dei promemoria,
  prima `[PROVA]`).
- **Marchio:** nessun «Dataflow» rimasto, salvo l'header `x-dataflow-client-ip` (`src/lib/client-ip.ts`): è il nome
  che il proxy deve impostare, va cambiato insieme alla configurazione nginx. Manifest «inKarma CRM», scorciatoie
  «Nuovo progetto web/marketing», token CSS `--ws-web`/`--ws-mkt`. Le icone PNG non sono state rigenerate
  (`scripts/render-icons.mjs` ora scrive «inKarma»).
- **Trappole:** l'urgenza conserva le chiavi `standard|priorita|emergenza` (etichette Normale/Alta/Urgente); le regole
  di assegnazione tornano ordinate per linea (`mkt` prima di `web`); l'idempotenza della creazione è in memoria per
  `utente:intakeId` (~10 minuti, un solo processo pm2).

### Domini, monitoraggio, servizi, rinnovi, documenti, file e trasferimenti

Design e contratti: [docs/domini-servizi/DESIGN.md](docs/domini-servizi/DESIGN.md) e
[DESIGN-FILE.md](docs/domini-servizi/DESIGN-FILE.md); prompt degli agenti in `docs/domini-servizi/prompts/`.

- **Download ZIP multiplo:** `POST /api/drive/zip` (form urlencoded/multipart: `storage` + `path` ripetuti, fino a 5000;
  sessione + same-origin: `Origin` diverso o `Sec-Fetch-Site` non `same-origin`/`none` -> 403) condivide con il GET
  la funzione `zipResponse`. Il client invia un `<form method=post>` nascosto (`submitZipForm`), quindi il browser
  scarica in streaming senza Blob e senza limite di lunghezza dell'URL (rimosso `MAX_ZIP_URL_LENGTH` e il pulsante
  disabilitato). Gli errori restano JSON (il form naviga in primo piano; il client controlla prima che la selezione
  non sia vuota). Barra strumenti: «Scarica tutto l'archivio» / «Scarica la cartella» (percorso `""` = radice).
  Nome file: `<cartella>.zip` o `archivio-<storage>-AAAA-MM-GG.zip` (giorno di Roma, `src/domain/drive-zip-name.ts`).
- **Database:** migrazione `drizzle/20261206054900_domini_servizi_file` (9 tabelle: `domain_name`, `domain_check`,
  `service`, `renewal_log`, `renewal_reminder`, `customer_document`, `file_share`, `file_share_recipient`,
  `file_share_download`). Helper condivisi: `src/domain/billing-period.ts` (periodi, fine mese ancorato),
  `domain-name.ts` (normalizzazione, punycode), `domain-expiry.ts` (scadenza effettiva = la più tarda tra registro
  e data manuale), `src/server/renewals.ts` (`listRenewals`, unica fonte per Rinnovi, scheda cliente ed email).
- **Lookup domini** (`src/server/domain-lookup/`): RDAP via bootstrap IANA, ripiego WHOIS porta 43 con parser
  (gTLD, .it, .eu, .de, .uk…), DNS live (NS/A/AAAA/MX), provider DNS dedotto dai NS. Un lookup fallito conserva i
  dati buoni; una scadenza spostata in avanti scrive `renewal_log`. `DOMAIN_LOOKUP=off` = niente rete.
- **Monitor uptime** (`src/server/uptime.ts`): GET ogni 5 minuti con redirect, TLS, pagine d'errore note
  (WordPress, PHP, account sospeso…), protezione SSRF (IP verificato a ogni redirect), storico 30 giorni,
  avvisi al team dopo `monitoring.downAfterFailures` controlli e al ripristino.
- **Worker** (`src/server/monitor-worker.ts`, avviato da `instrumentation.ts`, `MONITOR_WORKER=off` per
  disattivarlo, spento in build ed e2e): uptime ogni 5 min; WHOIS, promemoria e manutenzione condivisioni
  ogni 15 min; pulizia dello storico una volta al giorno.
- **Promemoria di rinnovo** (`src/server/renewal-reminders.ts`): un'email per cliente, scadenza e soglia; claim
  idempotente su `renewal_reminder` (due processi durante un reload pm2 non inviano doppioni), 3 tentativi,
  reinvio manuale. `Mailer.send` accetta `bcc`. Impostazioni `renewals` e `monitoring` validate in
  `src/server/settings.ts`; pagina `/impostazioni/rinnovi`.
- **Domini** (`src/server/domains.ts`, `/domini`, `/domini/[id]`, riquadro cliente), ricerca globale anche per
  dominio (`SearchResult.domains`, opzionale). Cambiare nome a un dominio azzera i dati letti e lo storico.
- **Servizi e rinnovi** (`src/server/services.ts`, riquadro «Servizi e costi», `/rinnovi`): il rinnovo di un dominio
  non è un servizio (prezzo su `domain_name.renewalPriceCents`, data = scadenza del dominio).
- **Documenti del cliente** (`src/server/customer-documents.ts`, `POST /api/customer-documents`,
  `GET /api/customer-documents/[id]`): contenuto verificato (magic bytes, indice zip OOXML/ODF, UTF-8), file in
  `uploads/customers/<id>/` (già nel backup). «Nuovo cliente» su `/clienti` (`CustomerForm` esportato).
- **File e trasferimenti** (`src/server/files/`, `/api/drive/**`, `/file/**`, pagina pubblica `/t/[token]`,
  `/api/t/**`): `StorageDriver` per disco del server e Hetzner Storage Box (WebDAV), upload a pezzi da 8 MB,
  download con Range, ZIP in streaming (ZIP64) scritto a mano, condivisioni con token hash+cifrato, password scrypt,
  cookie di sblocco HMAC, notifica al primo download per destinatario (link generico: max una l'ora), file dei
  trasferimenti cancellati alla scadenza solo dentro `Trasferimenti/`.
- **Configurazione:** nuove variabili `MONITOR_WORKER`, `DOMAIN_LOOKUP`, `FILES_LOCAL_ROOT`, `FILES_MAX_UPLOAD_MB`,
  `HETZNER_WEBDAV_URL/USER/PASS/ROOT` (le quattro Hetzner tutte o nessuna, controllate all'avvio e da
  `scripts/check-env`). `next.config.ts`: `experimental.proxyClientMaxBodySize = "16mb"` (il proxy tronca in
  silenzio i corpi oltre il limite, default 10 MB).
- **Trappole:**
  - nginx di produzione: `client_max_body_size` ≥ 16 MB (pezzi da 8 MB, documenti da 15 MB), altrimenti 413;
  - tracciamento della build: un percorso con radice dinamica e un suffisso fisso (`path.join(dataDir, "files")`,
    `<dir>/<n>-<id>.json`) viene letto come glob sul progetto e porta sorgenti e fixture nella release (il
    deploy si ferma con «sorgenti nella release»). Usare una sola `path.resolve(/*turbopackIgnore: true*/ …)`
    e annotare ogni `path.join` su una radice dinamica; non annotare il `path.join` esterno (traccia tutto il
    progetto, `data/` compresa). Non escludere `./src/**` in `outputFileTracingExcludes`: il glob
    toglie anche `node_modules/*/src` (react-pdf usa `linebreak/src`) e i PDF falliscono;
  - Hetzner: si usa l'account principale dello Storage Box (WebDAV attivo), confinato nella cartella
    `HETZNER_WEBDAV_ROOT` (obbligatoria, mai la radice: l'account vede anche i backup);
  - le sessioni di upload stanno in memoria (un solo processo pm2): un riavvio le perde, i temporanei orfani si
    puliscono dopo 24 h;
  - azienda predefinita: nome «inKarma», email vuota (va inserita in Impostazioni › Azienda: è la copia
    nascosta dei promemoria), sito `https://inkarma.it`; ragione sociale, P.IVA, indirizzo e PEC sono ancora
    quelli di Dataflow: vanno corretti in Impostazioni › Azienda. SMTP: server e casella dedicata solo nel
    `.env` del server (`SMTP_*`, `MAIL_FROM`), porta 465.
- **Correzioni dopo la review (prima del rilascio):**
  - la scadenza di un trasferimento prende un claim in memoria (`deletingFiles`) prima di toccare i file: mentre
    i file vengono cancellati non si può prolungare né eliminare la condivisione né crearne una nuova sugli
    stessi file; il worker rilegge ogni condivisione prima di cancellare (una prolungata nel frattempo resta) e
    chiude il link prima dei file; le pulizie bloccate ruotano invece di occupare sempre i primi 50 posti;
  - password dei link: il tentativo si conta prima della verifica scrypt (le richieste in parallelo non
    superano più il limite di 10 l'ora);
  - upload: due completamenti con lo stesso nome nella stessa cartella non si sovrascrivono più (nome
    riservato durante la scrittura); un pezzo reinviato e fallito torna «mancante»; download con `no-store`;
  - uptime: un controllo è registrato all'ora in cui è partito e viene scartato se uno partito dopo è già
    registrato (niente falso «offline» o avviso dopo un «Controlla ora»); cambiare l'indirizzo monitorato
    azzera stato, fallimenti consecutivi e certificato;
  - WHOIS/RDAP: una risposta parziale non cancella registrar, data di registrazione e scadenza già note; se
    manca la scadenza il lookup riprova dopo 6 ore;
  - promemoria: un reinvio automatico porta solo le voci ancora alla sua soglia; se sono passate alla soglia
    successiva il vecchio promemoria si chiude (niente due email nello stesso giro);
  - un dominio collegato a servizi del cliente attuale non si può spostare a un altro cliente;
  - `/rinnovi`: tutti gli scaduti (non più solo gli ultimi 90 giorni); il totale del periodo conta ogni
    rinnovo dei servizi frequenti (un mensile tre volte in 90 giorni).

### Nascita del progetto (copia di dataflow-crm `7fb3fc4`, senza Paccofacile)

- Progetto `inkarma-crm`, copiato da `dataflow-crm` al commit `7fb3fc4` (storia git inclusa, senza remote).
- **Tolto il modulo Paccofacile:** client e simulato, servizio spedizioni, worker delle etichette, tabella `shipment`,
  Impostazioni › Spedizioni (credenziali cifrate, colli, fatturazione), pagina e voce di menu «Spedizioni»,
  scheda «Spedizioni» e foglio di acquisto nella pratica, blocco «Ritiro dal cliente» e «Salva e richiedi ritiro»
  nella presa in carico, riquadro «Spedizione» nella pagina pubblica, email e variabili di spedizione
  (`{{corriere}}`, `{{tracking}}`…), la riga «di cui spedizione» del preventivo (`quoteShippingCents`/`quoteShippingLines`),
  le faccende di spedizione nella lista «Da fare», le variabili `PACCOFACILE_*` e `SHIPPING_WORKER`.
- **Restano:** indirizzo strutturato del cliente e autocompletamento Google Places, Ingresso = Corriere con tracking scritto a mano.
- **Database:** una sola migrazione iniziale (`drizzle/…_init`), rigenerata dallo schema senza spedizioni. Non è compatibile
  con i database di `dataflow-crm`: serve un `DATA_DIR` nuovo.
- Bozze della presa in carico: tornano a `v: 1` (niente blocco `pickup`).
- Notizie in `src/domain/news.ts`: la prima uscita non parla più di spedizioni.
- Nome del processo pm2 e dello script di deploy: `inkarma-crm`.
- Da fare: i dati dell'azienda, le condizioni e i testi delle email in `src/domain/defaults.ts` e `src/domain/news.ts` sono ancora quelli di Dataflow
  (condizioni, email e novità poi riscritte in «Progetti dell'agenzia ed email transazionali»; restano ragione
  sociale, P.IVA, indirizzo e PEC).
- `src/domain/address.ts` conserva funzioni scritte per Paccofacile (`validateForShipping`, `shipmentPartySchema`, `shippingPhone`): ora non le usa nessuno.
- I documenti in `docs/superpowers` sono storia di `dataflow-crm`; quelli sulle spedizioni non descrivono più il codice.

