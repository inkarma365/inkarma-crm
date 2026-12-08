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

### API esterna per agenti AI

Specifica in [docs/api/DESIGN.md](docs/api/DESIGN.md), piano in [docs/api/PLAN.md](docs/api/PLAN.md); resoconti dei sotto-agenti in
`docs/api/reports/`.

- **Schema e migrazione** `20261208143756_api_esterna`: colonna `user.is_service` (default false), colonna
  `customer.contactChangedByServiceAt` (segnalino «email cambiata da un account di servizio», lo scrive l'API e lo legge la pagina
  approvazioni) e tabelle `api_key`, `api_audit`, `api_audit_agg`, `api_idempotency`, `api_quota`, `api_action`.
- **Impostazioni**: blocco `api: { enabled }`, spento di default (kill switch; `API_DISABLED=1` vincerà sempre).
- **Account di servizio** (`src/server/api/service-accounts.ts`): nessun login (hook `databaseHooks.session.create.before` in
  `auth-core.ts`, nessuna riga `account`), mai approvano (`assertPerson` rifiuta `isService`), esclusi da assegnatari, elenchi
  utenti, `listTeam` (quindi niente reset password o disattivazione dalla pagina utenti) e da `notify`. Disattivarli annulla le
  loro `api_action` in attesa.
- **Nucleo di sicurezza** (`src/server/api/`, senza HTTP): chiavi `inkcrm_<keyId>_<secret>` con hash HMAC-SHA256 e pepper
  (`API_KEY_PEPPER`, obbligatoria in produzione salvo `API_DISABLED=1`: la verifica `check-env` la richiede), creazione, revoca e
  modifica solo in riduzione di scope e limiti; scope con preset e requisito «uno qualsiasi»; allowlist CIDR IPv4/IPv6 senza
  dipendenze; errori tipizzati; ETag forte; rate limit a token bucket e blocco per IP dopo 20 autenticazioni fallite al minuto;
  quote giornaliere atomiche (giorno Europe/Rome); idempotenza con prenotazione atomica; audit con aggregati dei fallimenti e pulizia
  giornaliera (worker `API_WORKER=off` per spegnerlo) con avviso agli admin 7 giorni prima della scadenza di una chiave;
  `authenticate` con tutti i controlli del punto 3 della specifica e `isApiEnabled` (kill switch).
- **Registro e pipeline HTTP**: ogni operazione si dichiara in `src/server/api/ops/*.ts` (`defineOperation`: scope statici, `anyOf`
  o funzione dell'input, classe di rate limit con costo per i batch, quota, `If-Match`, `bodyKind` json/raw/multipart, risposta
  JSON o stream). Una sola route `src/app/api/v1/[...path]` instrada sul registro (404, 405 con `Allow`, `OPTIONS` 405, nessun
  CORS) e `runOperation` esegue i passi 4-12 della specifica (riusabile dal server MCP): rate limit prima degli scope,
  validazione prima di prenotare l'`Idempotency-Key` (la prenotazione si libera se l'azione non è stata eseguita), DTO filtrato
  dallo schema di output, `ETag`, `Cache-Control: no-store`, `X-Request-Id`, audit per richiesta e aggregati per 401, 403 e 429.
  Operazioni `GET /me` e `GET /openapi.json` (OpenAPI 3.1 generata dal registro, con `x-scopes`). Il proxy lascia passare
  `/api/v1` e `/api/mcp` senza cookie, impone `Content-Length` sulle mutazioni (411) e i limiti sul body (1 MB, 9 MB per gli upload,
  413 in JSON). Test di sicurezza generati dal registro (`tests/unit/api-security.test.ts`) e helper `tests/helpers/api.ts`.
- **Area admin `/impostazioni/api`** (voce «API esterna» in `settings-nav`): interruttore con stato di `API_DISABLED`, account di
  servizio (crea, rinomina, disattiva; caselle di posta con una checkbox per casella che chiama `setAccountAccess`: l'editor ACL di
  Posta elenca solo persone, gli account di servizio ne sono esclusi, quindi `setServiceMailAccess` in `src/server/api/admin.ts`
  riscrive le altre righe invariate e mette `notify=false`), elenco chiavi con quote usate e richieste/errori a 24 ore, dialog «Nuova
  chiave» (preset, scope raggruppati con quelli ad alto rischio evidenziati, avviso di separazione con spunta, scadenza, CIDR, quote),
  modifica solo in riduzione, revoca con conferma, registro con filtri (`chiave`, `stato`, `operazione`, `dal`, `al`) e
  `GET /impostazioni/api/registro/export` (CSV, solo admin, celle con `= + - @` o tab/CR neutralizzate con un apice).
  Le action (`actions.ts`) usano `requireAdmin` e poi `recentSessionProblem()` (`src/lib/recent-session.ts`: sessione completa di
  better-auth, `session.createdAt` < 15 minuti e niente `impersonatedBy`; altrimenti messaggio italiano, nessun redirect).
  `keys.ts` non ha dipendenze di notifica: creazione, revoca e riduzione degli scope avvisano tutti gli admin dalle action
  (`notifyAdmins`). Test: `tests/unit/api-admin-actions.test.ts`, e2e `tests/e2e/api-keys.spec.ts`. `playwright.config.ts` passa
  `API_KEY_PEPPER` al server e2e (in produzione senza, `getPepper` lancia).
- **Prime operazioni di business** (Task 5, `src/server/api/ops/{catalog,search,customers,services}.ts`, DTO in `src/server/api/dto/`):
  `GET /catalog`, `GET /search` (solo i gruppi coperti dagli scope `*:read` della chiave), clienti (`GET/POST /customers`,
  `GET/PATCH /customers/{id}`; i campi email, telefono, indirizzo e consenso privacy richiedono `customers:contact`, gli altri
  `customers:write`), servizi (`GET/POST /customers/{id}/services`, `PATCH /services/{id}`, `renew`, `cancel`, `reactivate` con
  `If-Match` sull'ETag del servizio: un secondo rinnovo con l'ETag vecchio risponde 412), `GET /renewals`, documenti cliente (elenco e
  download in streaming con quota `download_bytes`). Un cambio di email o telefono fatto da un account di servizio valorizza
  `customer.contactChangedByServiceAt`. `updateCustomer` e le scritture dei servizi accettano un controllo eseguito nella stessa
  transazione della scrittura. Paginazione a cursore in `src/server/api/pagination.ts`, helper di test della denylist in
  `tests/helpers/api-denylist.ts`.
- **Progetti, attività, calendario** (Task 6, `src/server/api/ops/{jobs,tasks,events}.ts`, DTO in `src/server/api/dto/{jobs,tasks,events}.ts`, letture in `src/server/api/job-read.ts`):
  `GET/POST /jobs`, `GET/PATCH /jobs/{id}` (ETag sui campi del progetto, categorie e servizi: una nota dell'agente non lo invalida), `POST /jobs/{id}/notes`,
  `POST /jobs/{id}/status` (`If-Match`; mai email al cliente né link; `chiuso` e `annullato` richiedono anche `jobs:close`; `proposta_inviata`
  e la risposta al preventivo restano del flusso preventivo), `PUT/DELETE /jobs/{id}/assignees/{userId}` (solo persone attive),
  `POST /jobs/{id}/attachments` (multipart, foto fino a 8 MB, quota `upload_bytes` prima della scrittura), `GET/POST /tasks`,
  `PATCH /tasks/{id}`, `complete`, `reopen` (un'attività non accessibile all'account è 404), `GET/POST /events`, `PATCH /events/{id}`
  (intervallo massimo 92 giorni, orari `Europe/Rome`, sincronizzazione Google Calendar come per una persona). `manualStatusError` ora è
  applicata nel servizio (`changeStatusManually` in `quote.ts`, dentro la transazione del cambio di stato), usata dall'action e dall'API.
  `editJob`, `updateTask` e `updateEvent` accettano un controllo `check` eseguito nella transazione della scrittura (If-Match).
  Il token pubblico del progetto non compare in nessuna risposta né nei record di idempotenza.
- **Domini** (Task 7, `src/server/api/ops/domains.ts`, DTO in `src/server/api/dto/domains.ts`): `GET/POST /domains`, `GET/PATCH /domains/{id}`,
  `POST /domains/{id}/whois-refresh` e `/check` (`rateClass` costly e quota `costly`, 1 unità prima della chiamata di rete; riusano
  `refreshDomainWhois` e `checkDomainNow`/`checkSite` con il loro anti-SSRF, mai `allowPrivate`; un errore di rete diventa 502
  `upstream_error` con testo fisso). Nessuna eliminazione in v1. Un `monitorUrl` con `user:pass@` è rifiutato (422, anche dalla UI) e
  il DTO non lo mostra mai, nemmeno per righe vecchie. ETag sui soli campi modificabili (le letture WHOIS e del monitor non lo invalidano).
  La lettura in background dopo la creazione o il cambio nome è ora `startDomainReading` (`src/server/domain-read.ts`), usata dall'action e
  dall'API: l'API la conta come 1 unità `costly` presa alla scrittura. `updateDomain` accetta un controllo `check` nella transazione.
  `customerLabel` e la ricerca per nome cliente solo con `customers:read`.
- **Coda di approvazione `/approvazioni`** (`api_action`): preventivi, schede progetto, avvisi di stato e condivisioni pubbliche
  proposti da un agente non partono mai da soli. `POST /jobs/{id}/notify-requests` e `POST /shares` rispondono 202 e non
  inviano nulla né creano link; `GET /actions` e `GET /actions/{id}` mostrano solo le richieste della propria chiave. Una persona
  (assegnatari del progetto e admin; per le condivisioni solo admin; mai un account di servizio) approva con «Approva e invia»
  o rifiuta: l'approvazione ricontrolla tutto, usa i servizi esistenti con la persona come autore e, se qualcosa non torna,
  segna la richiesta «fallita» con un errore in italiano senza inviare nulla. Doppia approvazione impossibile (UPDATE atomico).
  Condivisioni: scadenza obbligatoria entro 30 giorni, al massimo 5 destinatari noti al CRM. Avviso «contatto modificato via API
  negli ultimi 7 giorni», voce di menu con badge, scheda in Oggi, notifica push agli approvatori. Colonna
  `file_share.proposedByActionId` (migrazione `20261208171058_share_proposta_agente`), badge «Proposta dall'agente».
- **Operazioni file** (`/files`, `/files/download`, `/files/upload`, `/files/folders`, `/files/rename`, `/files/move`): elenco con cursore,
  download in streaming (quota `download_bytes`), upload raw fino a 9 MB (quota `upload_bytes` prima di scrivere), mai sovrascrittura
  (409; creazione esclusiva atomica nel driver locale con `link(2)`, `If-None-Match` su WebDAV). `DriveExistsError` tipizzato nei driver.
  `Content-Disposition` dei download con `filename*` (RFC 6266). Il driver locale non rifiuta più nomi che iniziano con `..`.
- **Operazioni posta** (Task 10, `src/server/api/ops/mail.ts`, DTO in `src/server/api/dto/mail.ts`): `GET /mail/accounts` (solo le caselle
  concesse all'account di servizio, con le cartelle), `GET /mail/messages` (conversazioni, cursore opaco), `GET /mail/messages/{id}`
  (testo semplice, al massimo 10 messaggi per pagina, dal più recente; contesto cliente solo con `customers:read`, progetti con
  `jobs:read`, domini con `domains:read`), `GET /mail/messages/{id}/attachments/{partId}` (≤ 25 MB, in streaming, quota `download_bytes`),
  `POST /mail/messages/batch` (smistamento ≤ 100 id: letto, stella, archivia, sposta, spam, posticipa, correzione; mai cestino né
  eliminazione; classe di rate limit `triage`, 300 unità al minuto per chiave, un'unità per id distinto), bozze `GET/POST /mail/drafts`, `GET/PATCH/DELETE /mail/drafts/{id}` (solo le
  proprie, `If-Match`, solo prima dell'approvazione, ≤ 10 destinatari, niente BCC, quota `drafts`) e `POST /mail/drafts/generate`
  (`mail:ai` + `mail:draft`, sincrona, timeout 120 s, quota `ai_tokens` controllata prima e scalata dopo con i token di `ai_run`).
  L'agente non invia, non programma e non approva mai: le bozze entrano in «Da approvare» con `origin` = `api` (nuovo valore di
  `DRAFT_ORIGINS`, nessuna migrazione: la colonna è testo senza vincolo), mostrate come «Proposta dall'agente»; `approveDraft`
  resta solo per le persone (`assertPerson`). I contenuti di terzi stanno sotto `untrusted`. `writeDraft` accetta `origin`.
- **Server MCP** (Task 11, `src/server/api/mcp.ts`, route `src/app/api/mcp/route.ts`, dipendenza esatta
  `@modelcontextprotocol/server` 2.5.0, l'SDK ufficiale v2: già presente come dipendenza transitiva di `shadcn`): `POST /api/mcp`,
  Streamable HTTP stateless con risposte JSON (nuovo server e transport a ogni richiesta, niente SSE né sessioni); GET, DELETE e
  OPTIONS rispondono 405 con `Allow: POST`. Stessa autenticazione e stesso kill switch del REST (solo Bearer, chiave in query 400,
  cookie ignorati, 401 generico, 503), stessi header di sicurezza. `tools/list` mostra solo i tool coperti dagli scope della chiave
  (per gli scope «funzione dell'input» conta la base, cioè l'input senza campi opzionali); il nome è l'`id` con `_` al posto di `.`;
  lo schema è lo Zod di params, query e body appiattiti in un solo oggetto (un nome ripetuto fa fallire la costruzione), più
  `idempotencyKey` (obbligatorio sulle mutazioni) e `ifMatch`. `tools/call` esegue `runOperation` (stessa pipeline del REST,
  audit con metodo `MCP`): ogni errore, anche 428 senza `idempotencyKey`, è un risultato `isError` con `structuredContent`
  `{ error, requestId, status }`; uno scope mancante e un tool inesistente danno la stessa risposta JSON-RPC `Unknown tool`. Le
  operazioni binarie (`bodyKind` raw o multipart, `responseKind` stream) non sono tool: `isBinaryOperation` lo ricava dal registro.
  Ogni descrizione e le `instructions` del server portano l'avvertenza sui contenuti `untrusted`, ripetuta come primo blocco di
  testo di un risultato che li contiene. Test: `tests/unit/api-mcp.test.ts`.

### Assistenza: ticket di supporto collegati alla casella di supporto (`/tickets`, `/assistenza`)

Specifica in [docs/assistenza/DESIGN.md](docs/assistenza/DESIGN.md); resoconti dei sotto-agenti in `docs/assistenza/reports/`.
Migrazione `20261208123009_assistenza`: tabelle `ticket`, `ticket_message`, `ticket_event`, `ticket_mail_link`, `ticket_canned`,
`ticket_block`, `ticket_rate`, `ticket_pow_used`, tabella virtuale FTS5 `ticket_message_fts` (con trigger ai/au/ad scritti a mano
nel file SQL) e colonna `mail_draft.ticketId`. Novità n. 12. Nessuna nuova dipendenza.

- **Rotte pubbliche** (senza login, in `src/lib/public-paths.ts`): `/tickets` (modulo con prova di lavoro), `/tickets/[token]`
  (portale: conferma, risposta, risolvi, riapri, voto), `/tickets/recupera`. POST fino a 9 MB (`TICKET_POST_MAX`; nginx ha già
  `client_max_body_size 10m`), risposte `Cache-Control: private, no-store`.
- **Rotte interne**: `/assistenza`, `/assistenza/[code]`, `/impostazioni/assistenza`, `/api/assistenza/allegati/[ticketId]/[fileId]`,
  `/api/assistenza/conteggio` (badge del menu). Voce «Assistenza» nel menu, carte in «Oggi» e nella scheda cliente, ricerca globale.
- **Impostazioni**: blocco `tickets` (strict, `ticketSettingsSchema`). `intakeSince` lo imposta il server quando si accende l'ingresso
  email o cambia la casella: senza, l'ingresso aggancia solo le risposte a ticket esistenti e non crea ticket.
- **Variabili**: `TICKET_WORKER=off` non avvia il worker (ingresso email, coda AI, SLA, pulizie); `TICKET_DNS=fake` sostituisce il
  controllo MX del modulo (solo test ed e2e, rifiutata in produzione da `src/lib/deploy-env.ts`). Allegati dei ticket in
  `$DATA_DIR/ticket-uploads/<ticket>/`: stanno nel backup della cartella dati.
- **Non indicizzato**: `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` su tutto il dominio (`next.config.ts`), meta robots nel
  layout, `/robots.txt` con `Disallow: /`.
- **Worker** (`src/server/tickets/worker.ts`, avviato da `src/instrumentation.ts`): ogni 20 s ingresso dalla casella di supporto,
  bozze, coda AI, email automatiche; ogni 5 min SLA, risoluzione/chiusura automatica, pulizia dei non confermati (48 h) e
  `purgeAntibot`. Nessuna risposta al cliente parte da sola: passa dalle bozze della Posta (finestra per annullare compresa).
- **Antibot**: prova di lavoro SHA-256 firmata (17/19 bit, +3 sotto carico), trappola, tempo minimo 3 s, limiti per IP/indirizzo/ticket
  in `ticket_rate`, controllo DNS del dominio, blocchi, tetto di 3 email automatiche/ora per indirizzo.
- **Trappole**: i file Posta `src/server/mail/send/{compose,smtp}.ts` hanno ora `ComposeInput.headers` (`Auto-Submitted`, ecc.) e
  `ComposeAttachment.cid`. Posta non salva `Auto-Submitted` in ingresso: le email automatiche si riconoscono da indirizzo, bulk,
  punteggio spam e categoria. `ticket_pow_used` e `ticket_rate` si scrivono solo dal codice dei ticket. Dietro nginx serve `X-Real-IP`
  (vedi docs/deploy.md): senza, tutti i clienti condividono lo stesso limite per IP.
- **Test**: unit `tests/unit/tickets-*.test.ts`, e2e `tests/e2e/tickets.spec.ts` (usa `TICKET_DNS=fake` da `playwright.config.ts`).
  `vitest.config.ts`: `testTimeout` 30 s, perché la prova di lavoro e i grafi di import delle rotte superano 5 s sotto carico.

### Croato, fase 0: fondamenta i18n (nulla di visibile nel CRM)

Piano in [docs/i18n/PIANO.md](docs/i18n/PIANO.md), termini in [docs/i18n/GLOSSARIO.md](docs/i18n/GLOSSARIO.md). Solo file nuovi:
`src/i18n/**` (catalogo tipizzato it/hr, formati, Novità 1–11 ed etichette in croato), `scripts/i18n-scan.ts` (testi italiani
rimasti nel codice), `tests/unit/i18n-*.test.ts`. Nessuna pagina li usa ancora, nessuna migrazione.

- **Trappola per chi lavora ora**: `src/i18n/messages/labels.ts` importa le mappe `*_LABELS`. Se aggiungi o togli una voce in una
  di quelle mappe e `tsc`/`next build` fallisce lì, aggiorna anche il lato `hr` nello stesso file.
- **In attesa** che i lavori in corso siano chiusi e committati: collegamento (`user.locale`, proxy, layout, utenti/profilo) ed
  estrazione dei testi.

### Posta: client email multi-casella con assistente AI (`/posta`)

Specifica in [docs/posta/DESIGN.md](docs/posta/DESIGN.md) (dati, flussi, sicurezza) e [docs/posta/UX.md](docs/posta/UX.md)
(schermate, linguaggio visivo); resoconti dei sotto-agenti in `docs/posta/reports/`. Migrazione `20261208112021_posta` (tabelle
`mail_account`, `mail_account_access`, `mail_folder`, `mail_message`, `mail_draft`, `mail_rule`, `mail_sender_pref`,
`mail_subscription`, `mail_feedback`, `ai_kb_doc`, `ai_skill`, `mail_account_kb`, `mail_account_skill`, `ai_run`). Novità n. 11.

- **Dipendenze** (tutte JS puro, nessun modulo nativo): `imapflow`, `sanitize-html`, `html-to-text`, `fflate` (zip delle skill).
- **Variabili**: `OPENROUTER_API_KEY` (vuota: client email funzionante, assistente spento); per test ed e2e `OPENROUTER_TRANSPORT=fake`,
  `MAIL_IMAP_TRANSPORT=fake` (caselle da `tests/fixtures/mail/<indirizzo>.json`), entrambe rifiutate in produzione da
  `src/lib/deploy-env.ts`; `MAIL_SYNC=off` non avvia sincronizzazione, IDLE, smistamento e invii programmati. `MAIL_TRANSPORT=outbox`
  vale anche per la posta inviata dalle caselle.
- **Caselle**: password IMAP/SMTP cifrate con `SECRETS_KEY`, mai al client né nei log. Procedura guidata in 3 passi con «Prova
  connessione» (`/posta/impostazioni/caselle/nuova`); colore (10 «francobolli»), scopo, firma, modello OpenRouter, knowledge base e
  skill per casella; accesso degli operatori per casella (`mail_account_access`, ogni route riverifica e risponde 404).
- **Sincronizzazione** (`src/server/mail/sync*.ts`, `idle.ts`): worker nel processo (instrumentation), IDLE sulla INBOX, rilettura
  periodica delle altre cartelle; claim atomici perché `pm2 reload` tiene due processi per qualche secondo. Corpi e allegati letti su
  richiesta dal server IMAP; HTML sanitizzato e mostrato in iframe sandbox senza script, immagini remote solo su richiesta.
- **Smistamento AI** (`src/server/ai/triage*.ts`): correzione della persona → regole → euristiche → LLM (JSON strutturato:
  priorità 0-3, categoria, spam/phishing, riassunto, azione suggerita). Coda ogni 20 s dopo 30 s di avvio, 3 alla volta, budget
  mensile (`monthlyBudgetUsd`, spesa in `ai_run`). I messaggi `saltato` per errore del modello tornano in coda (ultimi 3 giorni) quando
  il modello è di nuovo disponibile. Le regole con condizione sulla categoria applicano «sposta»/«segna letto» dopo lo smistamento.
- **Bozze AI** (`src/server/ai/draft-generate.ts`, prompt in `src/server/ai/prompts/`): il prompt di sistema contiene sempre la
  knowledge base della casella, poi le skill (sempre attive o «su richiesta» lette via tool di sola lettura), lo scopo e la firma;
  l'email è passata come dato tra delimitatori. Streaming via SSE (`/api/posta/bozze/genera`), bozze automatiche per le email che
  lo richiedono.
- **Regola di ferro**: solo `approveDraft` porta una bozza a `programmata`; il worker (`drafts-worker.ts`) la reclama in modo atomico
  (`in_invio`) e la invia via SMTP con copia in «Inviata»; nessun nuovo tentativo automatico (errore → `errore`, la persona decide).
  Finestra di annullamento (`cancelSend` → `bozza`). Le bozze vuote di email nuove si cancellano dopo un giorno.
- **Viste** (`MAIL_VIEWS`): tutte le caselle, «Da approvare» (scrivania di approvazione), «Bozze e programmate» (`/posta/bozze`),
  importanti, da rispondere, in attesa di risposta, con stella, rimandate, newsletter, spam sospetto, più casella/cartella; ricerca con operatori (`src/domain/mail/search-query.ts`), scorciatoie da
  tastiera, composizione in finestre (max 2) su desktop e a pagina intera (`/posta/scrivi`) su telefono. Eventi in tempo reale via SSE
  (`/api/posta/eventi`), badge «Posta» nel menu e scheda in «Oggi».
- **Iscrizioni** (`/posta/iscrizioni`): newsletter e invii massivi raggruppati per mittente da `List-Unsubscribe`; disiscrizione
  one-click RFC 8058 (unica richiesta verso URL di terzi, con guardia anti-SSRF), `mailto:` inviato dalla casella, altrimenti link;
  «Blocca» crea una regola sul mittente esatto (nuova condizione `fromAddress`).
- **Regole** (`/posta/impostazioni/regole`): condizioni su mittente (esatto, contiene, dominio), destinatario, oggetto, `List-Id`,
  categoria; azioni sposta, segna letto, categoria, priorità, salta l'AI, niente bozza automatica, avviso. Suggerite quando la
  persona corregge almeno due volte allo stesso modo lo stesso mittente.
- **Allegati**: max 25 MB per email (`maxAttachmentsMb` 1-25), `proxyClientMaxBodySize: "26mb"` in `next.config.ts`; mai
  `text/html`/SVG inline, `nosniff`.
- **Menu**: «Posta» entra in `MAIN_NAV`; la barra in basso del telefono ora divide `MAIN_NAV` a metà attorno al pulsante «+» invece di
  aspettarsi esattamente 4 voci.
- **Test**: unitari `tests/unit/mail-*.test.ts`, `ai-*.test.ts`; e2e `tests/e2e/posta.spec.ts` (caselle, lettura con analisi,
  invio solo dopo l'approvazione e annullamento, bozze, scrivania, iscrizioni, accessi dell'operatore). `playwright.config.ts` avvia
  il server con i trasporti finti.
- **Limiti noti**: l'adattatore IMAP reale è provato con il server finto, non ancora contro una casella vera; «Salva nei File» non c'è;
  l'elenco iscrizioni non è paginato.

### Progetti unificati con categorie e servizi modificabili

Niente più linee `web` / `mkt`: un solo elenco «Progetti» (`/progetti`). Specifica: migrazione con le tabelle `project_category`,
`project_service`, `job_category`, `job_service` (seed Siti web, Marketing, AI, Automazione + i vecchi tipi come servizi, `altro` escluso).

- **Categorie multiple**: un progetto ha 1+ categorie e 0+ servizi (il servizio appartiene a una delle categorie scelte). Colori da una
  palette fissa (`CATEGORY_COLORS`, token `--cat-*`, helper `categoryColorClass`), mai classi Tailwind dinamiche.
- **Impostazioni › Categorie** (`/impostazioni/categorie`, `categories-editor.tsx`, azioni in `categorie/actions.ts`): crea, rinomina,
  colora, riordina, archivia/ripristina categorie e servizi; l'ultima categoria attiva non si archivia. Gli id sono slug fissi alla
  creazione: rinominare non rompe regole, link o storico. Una voce archiviata non si assegna più, ma resta sui progetti che l'hanno.
- **Regole di assegnazione**: `categoryId` + `serviceId` opzionali al posto di workspace/tipo (migrate: web→siti_web, mkt→marketing,
  tipo→servizio, `altro`→qualsiasi). Un progetto corrisponde se ha la categoria (e il servizio, se indicato). Anteprima con servizio.
- **Condizioni uniche**: un solo testo (migrazione: testo web, più il testo marketing sotto un titolo «Marketing» se diverso e non vuoto).
  Le firme già raccolte hanno lo snapshot e non cambiano. L'anteprima PDF (`POST /impostazioni/condizioni/anteprima`) riceve solo `text`.
- **Redirect dei vecchi link**: `/w/web` → `/progetti?categoria=siti_web`, `/w/mkt` → `/progetti?categoria=marketing`,
  `/w/[ws]/nuova` → `/progetti/nuovo` (con `?da=`).
- **Codici**: i progetti nuovi sono `PRJ-<anno>-<seq>`; quelli esistenti (WEB/MKT) restano invariati. `job.workspace`,
  `job.category` ed `event.workspace` sono legacy: non più scritti né letti.
- **Test**: `tests/e2e/settings.spec.ts` (regola categoria/servizio, condizioni uniche, pagina Categorie).

### Logo ufficiale modificabile e preventivo su carta intestata (Impostazioni › Logo, Preventivi)

Parti A e B di [docs/preventivo-logo/DESIGN.md](docs/preventivo-logo/DESIGN.md). Migrazioni `20261208120657_brand_logo` (tabella `brand_asset`)
e `20261208122536_preventivo_link` (tabelle `quote_link`, `quote_view`, con backfill). Novità n. 10 in `src/domain/news.ts`.

#### Parte A: logo

- **Dati**: `brand_asset` (una riga per `kind`, per ora solo `logo`): byte nel DB (entra nei backup, lo vedono web e worker), `sha256`,
  larghezza/altezza, nome file. `src/server/brand-logo.ts`: `getBrandLogo` (cache per processo, rivalidata con una select del solo hash),
  `saveBrandLogo`, `removeBrandLogo`, `logoUrl`, `validateLogo`. Solo PNG e JPEG, decisi dai **byte** (`src/domain/image-header.ts`,
  `readImageInfo`, nessuna dipendenza): max 1 MB, lati 64-4000 px, rapporto 0,5-10; PNG interlacciati e JPEG non RGB/grigio rifiutati;
  SVG con messaggio dedicato. Il risultato di `readImageInfo` ha in più `unsupported` ("interlaced" | "cmyk").
- **Rotte**: `POST/DELETE /api/settings/logo` (`requireAdmin`, `readLimitedFormData` 1,1 MB); `GET /brand/logo/[hash]` pubblica
  (`/brand/` in `PREFIXES` di `src/lib/public-paths.ts`), `immutable` un anno, 404 se l'hash (primi 16 caratteri dello sha256) non è
  quello attuale: nessun redirect, un URL vecchio resta vecchio.
- **UI**: `/impostazioni/logo` (`logo-form.tsx`), voce «Logo» dopo «Azienda». «Anteprima PDF» è un POST alla route delle condizioni.
- **PDF**: `src/pdf/letterhead.tsx` (`Letterhead`, `companyLines`, `PdfLogo`), riusabile dal PDF del preventivo. Logo max 180 x 40 pt a
  sinistra, dati azienda accanto; senza logo l'intestazione è identica a prima (nome 15 pt + 3 righe). `ProjectSheetData.logo`
  (opzionale) è riempito da `loadProjectSheetData` e dall'anteprima delle condizioni.
- **Email**: logo **inline via CID** (`cid:logo@crm`), mai remoto. `Brand.logo` + `brandWithLogo(db, settings)` (`brandFromSettings`
  resta pura); tutti gli invii reali passano da `brandWithLogo`. `renderEmail(input, brand, { logoSrc })`: con logo la fascia diventa
  un header bianco con l'immagine (altezza 40) e una riga brand di 3 px. `sendCustomerEmail`/`sendTeamEmail` (e l'invio condivisioni)
  aggiungono l'allegato inline `logo.png|jpg` (`logoAttachments`). L'anteprima e la prova in Impostazioni › Messaggi: anteprima con
  l'URL pubblico, prova inviata con CID e allegato.
- **Trappola corretta**: `smtpMailer` copiava negli allegati solo `filename` e `content`, quindi `cid`/`contentType`/`contentDisposition`
  andavano persi; ora passano a nodemailer (`MailAttachment` in `src/server/deps.ts`) e l'outbox JSON registra anche `cid`.
- **Pagine pubbliche**: `PublicHeader` mostra il logo (`alt` = nome azienda) quando c'è. Riceve `logoUrl?`: se omesso lo legge da solo
  (così coprono anche le pagine `not-found`); `null` forza la versione testuale.
- **Test**: `image-header`, `brand-logo`, `brand-logo-routes`, `email-logo`, `email-layout`, `pdf`, `public-paths` in `tests/unit/`
  (fixture reali in `tests/fixtures/logo/`, PNG costruiti in `tests/helpers/images.ts`); e2e in `tests/e2e/settings.spec.ts`.

#### Parte B: link del preventivo, PDF su carta intestata, tracciamento apertura

- **Dati**: `quote_link` (una riga per versione inviata, fotografia di importo e descrizione: `job.quote*` viene sovrascritto dalle
  revisioni; token 26 caratteri, contatori `openCount` / `pdfDownloadCount`, `firstOpenedAt` / `lastOpenedAt`) e `quote_view` (log
  grezzo: `fetch` = GET del server, `open` = beacon JS, `pdf` = download; ip e user agent come `quoteResponse`). La migrazione fa il
  **backfill**: una riga `quote_link` per ogni `job` con `quoteVersion > 0` e importo, token `lower(hex(randomblob(13)))` (accettato da
  `isQuoteToken`). `sendQuote` crea il link **dentro la transazione** di `changeStatus` (`createQuoteLink` in `src/server/quote-link.ts`).
- **URL**: `/preventivo-<token>` (e `/preventivo-<token>/pdf`) con `rewrites` in `next.config.ts` verso `/preventivo/<token>`: un segmento
  dinamico non può avere un prefisso. Il proxy vede il path **originale**: `/preventivo-`, `/preventivo/` e `/api/preventivo/` sono in
  `PREFIXES` e in `CAPPED_PUBLIC_POST` (`src/lib/public-paths.ts`). Header `no-referrer` / `noindex` anche per questi path. Niente Open
  Graph con importo o descrizione. `outputFileTracingIncludes` copia i font per `/preventivo/**` (PDF pubblico).
- **Che cos'è un'apertura**: il GET server della pagina scrive solo `fetch` (`recordQuoteFetch`, in `after()`): scanner e anteprime di
  WhatsApp/Telegram lo fanno senza che il cliente legga. L'apertura vera è il beacon `quote-open-beacon.tsx` (dopo 1,5 s di pagina
  visibile, una volta per scheda: `sessionStorage` `quote-open:<token>`) verso `POST /api/preventivo/<token>/open` (sempre 204, max 30
  richieste al minuto per token+ip), oppure un download del PDF dalla pagina pubblica. `recordQuoteOpen` ignora le richieste con sessione
  staff e i bot (`isLikelyBot`, `src/domain/bots.ts`), deduplica ip+UA+tipo entro 30 minuti (aggiorna solo `lastOpenedAt`) e notifica gli
  assegnatari **solo alla prima apertura di ogni versione** (anche un PDF scaricato conta come prima apertura). `/s/<token>` con una
  proposta in attesa monta lo stesso beacon (`source: "progetto"`) sul link della versione corrente (`PublicJob.quoteLinkToken`).
- **Risposta dal link**: `respondToQuote` è ora `respondToQuoteForJob` più due ingressi; `respondToQuoteByLink` risolve `quote_link → job`
  e impone la versione del link (una versione superata dà `stale`). Action `src/app/preventivo/[token]/actions.ts`; `QuotePanel` riceve
  `action` e `bare` (la pagina del preventivo stampa importo e descrizione sulla carta intestata).
- **PDF**: `src/pdf/quote.tsx` (`renderQuotePdf`, dati da `loadQuotePdfData`): `Letterhead`, titolo, destinatario, oggetto, descrizione,
  totale con nota, riquadro con il link cliccabile, condizioni correnti su pagina nuova (`Conditions` esportato da `receipt.tsx`), piè di
  pagina con «Pagina x di y». Rotte: staff `GET /api/jobs/<id>/quote/pdf?version=` (non conta come apertura), pubblica
  `GET /preventivo-<token>/pdf` (conta; `HEAD` no).
- **Invio**: `sendQuote` accetta `attachPdf`; `changeStatus` guadagna `emailExtras` (link, etichetta del pulsante, allegati: chiamato dopo il
  commit, un errore nella generazione del PDF lascia `emailStatus: "errore"`). `{{link}}` dell'email del preventivo è il link
  `/preventivo-…` (anche nel testo WhatsApp), pulsante «Apri il preventivo»; nuovo segnaposto `{{link_progetto}}` (pagina `/s/`) in tutti i
  modelli. Dialog con «Link + PDF allegato» / «Solo link».
- **Staff**: `JobQuote.link` / `olderLinks` (`listJobQuoteLinks`), card della proposta con stato «Non ancora aperto» / «Aperto il …»,
  copia link, PDF, dettagli e interruttore per anteprime automatiche; voce «Il cliente ha aperto il preventivo v<n>» nella cronologia
  (sintetica, non una `note`: `note.authorId` è obbligatorio); occhio / occhio barrato nell'elenco progetti (`JobListRow.quoteOpenedAt`).
- **Impostazioni › Preventivi** (`/impostazioni/preventivi`): chiave `quote` `{ amountNote, vatRate, validityDays, attachPdfByDefault }`; la
  scadenza è solo stampata, il link non scade (vedi «Decisioni D1-D5» sotto).
- **Conservazione**: `purgeOldQuoteViews` (365 giorni, `QUOTE_VIEW_RETENTION_DAYS`) nel passo «pulizia storico» del worker di monitoraggio;
  i contatori su `quote_link` restano. Da fare dal titolare: citare nell'informativa privacy la registrazione delle aperture.
- **Trappola**: i token dei link riempiti dal backfill sono esadecimali (26 caratteri), quelli nuovi base32; entrambi passano `isQuoteToken`.
- **Test**: `quote-token`, `bots`, `quote-link` (anche backfill, pulizia, rate limit), `public-paths`, `pdf`, `email-catalog` in `tests/unit/`;
  e2e `tests/e2e/quote-link.spec.ts`.

#### Decisioni D1-D5 (stesso DESIGN.md, ultima sezione)

Nessuna migrazione (`QuoteResponse` è una colonna JSON). Aggiorna la novità n. 10 (testi; la traduzione `NEWS_HR[10]` va riallineata).

- **D1, IVA**: gli importi restano imponibili. `quote.vatRate` (0-30, default 22; 0 = niente righe IVA) e `amountNote` ora facoltativa (default
  vuota). `src/domain/quote-totals.ts`: `quoteTotals`, `formatQuoteAmount` (azienda «1.000,00 € + IVA», privato «1.220,00 € IVA inclusa»),
  `quoteBreakdown` (cifra in evidenza + righe Imponibile / IVA n% / Totale). Usate da `{{importo}}` (`status.ts`, anche esempi dei modelli),
  pagina `/preventivo-…`, PDF, pannello di `/s/` (`PublicQuoteView.rows`), azioni pubbliche (`customerQuoteAmount`). Dialog di invio:
  «Importo (IVA esclusa)» e anteprima «Totale IVA inclusa»; la card staff mostra l'imponibile con l'IVA inclusa in piccolo.
- **D2, validità**: `quoteValidUntil` (`src/domain/quote-follow-up.ts`) = fine giornata Europe/Rome di invio + giorni. Dopo la scadenza il
  cliente può ancora rispondere: avviso nel pannello (`PublicQuoteView.expiredOn`), `QuoteResponse.afterExpiry = true` (solo risposte dal
  link), notifica «Preventivo approvato dopo la scadenza», avviso e badge «Scaduto il …» sulla card staff.
- **D3, notifiche**: `NotifyPayload.channels?: { push?, email? }` (default entrambi); la prima apertura usa `{ email: false }`.
- **D4, promemoria**: `quoteFollowUp` (`src/domain/quote-follow-up.ts`, costanti `QUOTE_NOT_OPENED_DAYS = 2`, `QUOTE_NO_ANSWER_DAYS = 3`) →
  `TodoJob.quoteHint`, riga sotto il titolo in `todo-row-job.tsx`. Nessuna email automatica al cliente.
- **D5, privacy**: `company.privacyUrl` (https o vuoto, default la pagina privacy del sito, in Impostazioni › Azienda) e nota di trasparenza
  `PublicTrackingNote` su `/preventivo-…` e su `/s/` quando il beacon è attivo. Testo per l'informativa: `docs/preventivo-logo/informativa-preventivi.md`.
- **Test**: `quote-totals`, `quote-follow-up`, `notify`, `quote`, `quote-link`, `settings`, `pdf`; e2e `quote-link.spec.ts`.

### Link rapidi nei menu (Impostazioni › Link)

Novità n. 8 in `src/domain/news.ts`. Nessuna migrazione.

- **Impostazione** `links: QuickLink[]` (`{ label, url, adminOnly }`) nella tabella `setting`, default `[]` in `DEFAULT_SETTINGS`
  (`src/domain/defaults.ts`). `deepMerge` tratta gli array come foglie: salvare una lista più corta la sostituisce, non la fonde.
- **Validazione** `quickLinkSchema` / `quickLinksSchema` in `src/domain/settings-validation.ts` (strict): nome 1–40 caratteri, URL
  max 500 che deve passare `new URL()` con protocollo solo `http:`/`https:` (l'indirizzo diventa un `href`: `javascript:`, `data:`,
  `ftp:` rifiutati), al massimo 20 link. Aggiunto a `patchSchema` in `src/server/settings.ts`.
- **Pagina** `/impostazioni/link` (`src/app/(app)/impostazioni/link/{page,actions}.tsx`, `src/components/settings/links-editor.tsx`),
  voce «Link» in `settings-nav.tsx`. L'azione fa `revalidatePath("/", "layout")` perché il menu si aggiorni.
- **Menu**: `src/app/(app)/layout.tsx` filtra sul server i link `adminOnly` per chi non è admin e passa solo `{label,url}[]`
  (`ShellLink`) a `AppSidebar` (gruppo in fondo, con tooltip nella modalità a icone) e, via `MobileTopBar`, a `UserMenu`
  (dopo le voci secondarie). `<a target="_blank" rel="noopener noreferrer">`, non `next/link`.
- **Test**: `tests/unit/settings-links.test.ts`, e2e in `tests/e2e/settings.spec.ts`.

### Google Calendar: collegamento, sincronizzazione bidirezionale (web + backend)

Progetto approvato: [docs/google-calendar/design.md](docs/google-calendar/design.md). Novità n. 7 in `src/domain/news.ts`.

Parte web (UI, rotte, azioni, configurazione, documentazione):

- **Rotte** `GET /api/google-calendar/connect` e `GET /api/google-calendar/callback`
  (`src/app/api/google-calendar/`). Non sono path pubblici (`src/lib/public-paths.ts` invariato): il cookie di sessione
  c'è, il proxy rimanda al login chi non ce l'ha. Redirect assoluti costruiti con `publicBaseUrl()`, mai con l'header Host
  (dietro il proxy può essere interno), sempre `Cache-Control: no-store`. `connect`: senza sessione → `/login?next=/profilo`;
  senza configurazione → `/profilo?google=errore&motivo=non_configurato`; altrimenti cookie `gcal_oauth` e 302 a Google.
  `callback`: `access_denied` → `annullato`; sessione, cookie o `state` non validi → `sessione`; `GoogleOAuthError.code` diventa
  `motivo` (`scope_mancante`, `scambio_fallito`, `email_mancante`); ogni altro errore → `scambio_fallito`, loggato solo con
  il messaggio (mai query string, `code` o token). Poi `saveGoogleCalendarLink` + `kickGoogleCalendarSync`, cookie sempre
  cancellato, redirect a `/profilo?google=collegato#profilo-google`.
- **PKCE e cookie** (`src/server/google-calendar/oauth-state.ts`): `state` e `code_verifier` casuali (32 byte, base64url),
  challenge S256. Cookie `gcal_oauth` = base64url(JSON `{u, s, v, exp}`) + "." + HMAC-SHA256 con chiave derivata da
  `BETTER_AUTH_SECRET` (etichetta `inkarma-gcal-oauth-v1`, il segreto di sessione non firma direttamente), confronto
  `timingSafeEqual`, scadenza 10 minuti, legato a `userId` e `state`. `httpOnly`, `sameSite=lax`, `path=/api/google-calendar`,
  `secure` in produzione. Come `icsSecret()`: in produzione senza `BETTER_AUTH_SECRET` lancia, in dev c'è un ripiego fisso.
  Test: `tests/unit/google-calendar-oauth-state.test.ts`.
- **Azioni** in `src/app/(app)/profilo/actions.ts`: `disconnectGoogleCalendarAction`, `updateGoogleRemindersAction`
  (poi `kickGoogleCalendarSync`), `syncGoogleCalendarNowAction` (senza client: «Google Calendar non è configurato»; altrimenti
  attende `syncGoogleCalendarUser` e restituisce lo stato aggiornato). Tutte con `requireUser()`, `userMessage`, `revalidatePath("/profilo")`.
- **UI**: `src/components/profile/google-calendar-settings.tsx`, sezione `profilo-google` «Google Calendar» sopra «Calendario sul
  telefono» (descrizione dell'ICS riscritta: serve soprattutto ad Apple Calendar). Stati: non configurato, non collegato (pulsante
  = link `<a>` a `/api/google-calendar/connect`), collegato (email, stato in ora di Roma, due select di promemoria, «Sincronizza ora»,
  «Scollega» con conferma), errore, revocato («Ricollega»). `?google=collegato` e `?google=errore&motivo=…` mostrati in riga, con
  un testo italiano per ogni `motivo`. `searchParams` della pagina è una Promise. Le liste `*_REMINDER_CHOICES` arrivano come
  props dalla pagina: il componente client non può importare `links.ts` (porta con sé il database).
- **Configurazione**: `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET` in `DEPLOY_ENV_KEYS`, `.env.example` e
  `docs/deploy.md`. `deployEnvReport`: **avviso** se mancano tutte e due, **errore** se ne è impostata una sola (non può
  funzionare). Test in `tests/unit/deploy-env.test.ts`.
- **Documentazione**: `docs/deploy.md`, sezione «Google Calendar (sincronizzazione)» (Google Cloud Console passo per passo,
  redirect URI `https://<dominio>/api/google-calendar/callback`, rotazione del segreto).
- **Trappole**:
  - con la schermata di consenso in **Testing** i refresh token scadono dopo **7 giorni**: va pubblicata («In production»);
  - app non verificata: avviso «Google non ha verificato questa app» (si prosegue da «Avanzate»), tetto di 100 utenti;
  - `redirect_uri_mismatch` se il redirect registrato non coincide con `PUBLIC_BASE_URL` + `/api/google-calendar/callback`;
  - chi aveva sottoscritto il link ICS in Google lo deve togliere, o vede ogni appuntamento due volte (la UI lo dice);
  - ruotare `SECRETS_KEY` rende illeggibili i refresh token: tutti devono ricollegare;
  - `code` e `state` arrivano nella query del callback: non loggare mai `req.url` né la query nelle rotte.

Parte backend:

- **Database:** migrazione `drizzle/20261208111611_google_calendar`. Tabelle:
  - `google_calendar_link`: una riga per utente. Contiene l'email Google, il refresh token cifrato con `encryptSecret` e AAD
    `google-calendar:<userId>`, `calendarId`, `syncToken`, `status` (`active|error|revoked`), `lastError`, `lastSyncAt`,
    `timedReminderMin` (predefinito 30), `allDayReminderMin` (predefinito 900 = alle 9 del giorno prima) e `connectedAt`.
  - `google_event_link`: mappa evento CRM ↔ evento Google per ogni utente, **senza FK** (serve proprio quando l'evento CRM
    è sparito), con `etag` e `hash` del payload inviato. Indice unico su `userId + googleEventId`.
  - La migrazione `…_posta` è stata generata dopo questa e la segue nella catena degli snapshot.
- **Moduli:**
  - `src/server/google-calendar/api.ts`: client REST con `fetch` iniettato, cache in memoria degli access token
    (scadenza − 60 s), un nuovo tentativo dopo un 401 e `GoogleApiError { status, reason }` senza token nei messaggi.
  - `oauth.ts`, `config.ts`, `links.ts`, `sync.ts`.
  - `src/domain/google-event.ts`: mappatura pura CRM ↔ Google, id Google deterministico (uuid del CRM senza trattini)
    e `hashOf`.
  - `events.ts`: aggiunto `eventToInput()`.
- **Sincronizzazione** (`syncUser`): prima pull poi push, con un lock per utente in memoria e flag «rerun».
  - Pull: `syncToken`; un 410 riparte con la lista completa.
    - Un etag uguale a quello salvato è una nostra scrittura e si salta.
    - Una cancellazione su Google toglie l'utente dagli assegnatari; se era l'unico, l'evento viene eliminato.
    - Un evento nuovo diventa un «appuntamento» assegnato a chi l'ha creato.
    - Ricorrenze ed eventi con orario su più giorni non vengono importati.
  - Push: riconciliazione per hash nella finestra da −30 a +365 giorni.
    - Un insert che risponde 409 diventa un patch; un patch che risponde 404 diventa un insert.
    - Il link di un evento sparito o non più assegnato porta alla cancellazione su Google.
  - Conflitti:
    - se l'evento è cambiato nel CRM e non è ancora stato inviato, vince il CRM;
    - se il CRM rifiuta una modifica (progetto chiuso, forma non rappresentabile), `hash = null` e la versione del CRM
      sovrascrive Google.
  - Calendario cancellato dal telefono: mappature azzerate e calendario ricreato nello stesso giro.
  - `invalid_grant` porta a `revoked` con una sola notifica. Un 429 o un `rateLimitExceeded` rimanda al giro dopo senza
    segnare errore.
- **Attivazione:**
  - passo `google calendar` del worker ogni 2 minuti (`runGoogleCalendarSync`; non fa nulla senza le credenziali OAuth);
  - `Deps.calendarChanged?` (facoltativo, `testDeps` invariato) è chiamato da `createEvent`, `updateEvent` e `deleteEvent`
    con gli assegnatari di prima e di dopo. `getDeps()` lo collega a `kickGoogleCalendarSync` con un `import()` dinamico,
    per evitare un ciclo `deps` ↔ `sync`.
  - `removeFutureJobEvents` (chiusura del progetto) non ha deps: le cancellazioni arrivano su Google al giro successivo
    del worker.
- **Test:** `google-event.test.ts`, `google-calendar-sync.test.ts`, `google-calendar-oauth.test.ts` e
  `monitor-worker.test.ts` esteso, su un Google finto in memoria (`tests/helpers/fake-google-calendar.ts`: syncToken,
  410, 409, etag, errori iniettati).
- **Questioni aperte:**
  - niente webhook `events.watch`: si usa il polling ogni 2 minuti;
  - cambiare i promemoria azzera tutti gli hash, quindi una modifica fatta dal telefono e non ancora letta viene
    sovrascritta dal CRM;
  - una disconnessione durante una sincronizzazione in corso può lasciare righe orfane in `google_event_link` (raro e
    innocuo).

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

