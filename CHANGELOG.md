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

### Niente avvisi per i certificati in scadenza

Il monitoraggio server non manda più l'avviso giornaliero (notifica ed email) per i certificati che scadono entro
`CERT_WARN_DAYS` (14) giorni: con più server e più controlli per server le email erano troppe. Novità 19.

- `src/server/health.ts` `alertsFor`: tolto il blocco «certificate» e la mappa in memoria `__crmHealthCertAlerts`
  (con `romeDay`); `alertsFor` non riceve più `deps`. Restano gli avvisi «down» e «recovered».
- Il certificato in scadenza continua a rendere il server «degraded» (`roundStates`) su `/health` e nelle impostazioni;
  un certificato scaduto o non valido fa ancora fallire il controllo, quindi può portare all'avviso «down».
- Tolte le chiavi `health.certTitle`, `certExpired`, `certToday`, `certDays` da `notify-text`; aggiornato
  `health.certNote` in `settings-monitoring` (it/hr).
- Il monitoraggio dei siti dei domini (`src/server/uptime.ts`) non ha mai avvisato per i certificati: invariato.

### e2e Posta: attesa della pagina dopo «Crea casella»

- `tests/e2e/posta.spec.ts` `addMailbox`: il controllo `toHaveURL(/caselle\/[^/]+$/)` era già vero su
  `/caselle/nuova`, quindi il test non aspettava la creazione e il `page.goto` successivo a volte interrompeva la
  navigazione del wizard (`net::ERR_ABORTED`, 2 esecuzioni CI su 3 il 19/12). Ora esclude `nuova` e aspetta il titolo
  della casella creata.

### Logo di inkarma.it

Il marchio era già quello del sito; ora c'è anche la scritta «inkarma» (DM Sans 550, tracking -2px a 44px, inchiostro
`#30131c`, come nell'header di inkarma.it). Novità 18.

- **Scritta vettoriale**: `scripts/render-wordmark.mjs <dmsans.woff2> [--png]` (fontkit, già nelle dipendenze) converte il
  testo in tracciati e scrive `assets/brand/wordmark.svg`, `assets/brand/logo.svg` (marchio + scritta), con `--png`
  `assets/brand/logo.png` (1254×264, trasparente) e `src/components/brand/wordmark-path.ts`. Nessun web font nel CRM.
  Il font (OFL) non è nel repository: il sito lo serve in `/assets/fonts/dmsans-latin.woff2`.
- **`<Wordmark>`** (`src/components/brand/wordmark.tsx`): svg `currentColor`, `role="img"` con nome «inkarma». Sostituisce
  il testo «inKarma» accanto al marchio in sidebar, barra mobile, `/login` (con «CRM» accanto) e `/health`. Colore
  `text-brand-ink` (nuovo token `--brand-ink`: `#30131c` in chiaro, `--foreground` in scuro).
- **Trappola**: `SidebarMenuButton` impone `[&_svg]:size-4` a ogni svg discendente; la scritta usa `h-5! w-auto!`.
- **Splash iOS**: `scripts/render-icons.mjs` mette la scritta sotto l'icona (inchiostro del sito in chiaro); PNG in
  `public/splash/` rigenerati con `node scripts/render-icons.mjs splash`.
- **Logo dell'azienda** (email ai clienti, PDF, pagine pubbliche): è un dato, non codice. In produzione si carica
  `assets/brand/logo.png` in Impostazioni › Logo (riga `brand_asset`); si toglie da lì.

### Unione note personali e dominio senza cliente

- **Migrazione** `20261219112913_unione_note_domini`: `SELECT 1`, il suo `snapshot.json` riunisce
  `note_personali` e `dominio_senza_cliente`, nate in parallelo dallo stesso snapshot (`unione_rami`). Stesso schema dei
  due rami applicati in qualsiasi ordine.

### Dominio senza cliente

Un dominio si può salvare senza cliente (`domain_name.customerId` null); collegarlo, cambiarlo o toglierlo resta possibile
dalla modifica. Senza cliente nessuno riceve l'avviso di scadenza. Novità 17 (la 16 è «Note»).

- **Migrazione** `20261219111052_dominio_senza_cliente`: ricostruisce `domain_name` (`__new_domain_name`, copia, drop,
  rename) con `customerId` nullable; FK verso `customer` e indici `domain_name_customerId_idx` / `domain_name_expiresAt_idx`
  invariati. Il drop non tocca `domain_check` (cascade), `service.domainId` e `job.domainId` (set null) solo perché
  `runMigrations` spegne le FK attorno all'intera esecuzione: non applicarla con altri strumenti a FK accese. Provato in
  `tests/unit/migration-dominio-senza-cliente.test.ts`.
- **Servizio** (`src/server/domains.ts`): `domainInput.customerId` accetta vuoto, null o assente → null; senza cliente
  `reminderEnabled` è sempre forzato a false (anche via API). `DomainDetail.customerName` / `customerLabel` ora nullable;
  `getDomain` e `listDomains` usano `leftJoin`. Togliere il cliente è rifiutato se servizi del cliente attuale sono
  collegati al dominio (stesso controllo del cambio cliente). Doppione di un dominio senza cliente: messaggio
  `domains.duplicateNoCustomer`. Tolta la chiave `domains.customerRequired` (non più usata).
- **Rinnovi**: `listRenewals` resta in `innerJoin` col cliente, quindi un dominio senza cliente non è un rinnovo: niente
  pagina «Rinnovi», promemoria, «Da incassare» né `GET /renewals`; escluso anche dal totale annuo
  ricorrente (`renewalsOverview`). `markDomainRenewed` lo rifiuta (`services.domainNoCustomer`) perché
  `renewal_log.customerId` è NOT NULL. La scadenza resta visibile in «Domini».
- **Trappola corretta**: la lettura WHOIS (`refreshDomainWhois`) scriveva una riga di `renewal_log` col `customerId` del
  dominio quando la scadenza avanzava: senza cliente avrebbe violato il NOT NULL. Ora la salta se il dominio non ha cliente.
- **Interfaccia**: nel modulo il cliente è facoltativo (testo d'aiuto); senza cliente l'interruttore del promemoria è spento
  e disattivato e il valore inviato è false. Elenco, scheda dominio, ricerca globale mostrano «Nessun cliente» senza link.
  L'avviso «sito offline» al team dice «nessun cliente» (`notify-text` `site.noClient`). `AgentEditNotice.customerId`
  facoltativo.
- **API**: `POST /domains` accetta `customerId` assente o null; `PATCH` con `customerId: null` scollega. Nel DTO
  `customerId` e `customerLabel` sono nullable; nella ricerca `domains[].customerName` può essere null. Ticket e contesto
  cliente della posta continuano ad abbinare per dominio solo i domini con cliente (`innerJoin`).
- Servizi e progetti non possono collegarsi a un dominio senza cliente (il dominio deve essere del loro cliente).

### Note personali

- **Migrazione**: `20261219110640_note_personali` crea la tabella `user_note` (`id`, `userId`, `title`, `body`, `createdAt`,
  `updatedAt`, indice su `userId, updatedAt`). Nessuna chiave esterna verso `user`, come `todo_pin`: gli utenti non si
  eliminano, si disattivano.
- **Pagina** `/note` (voce «Note» nel menu secondario, icona `NotebookPen`): note di testo con un nome, **private** di chi le
  scrive (nemmeno gli admin vedono quelle degli altri). Servizio `src/server/user-notes.ts`: ogni funzione prende l'id del
  proprietario e filtra su quello, un id altrui risponde «non trovata». Limiti in `src/domain/user-notes.ts`: nome 120
  caratteri, testo 50.000, 2000 note per account.
- **Interfaccia**: `components/notes/notes-board.tsx` (schede, ricerca lato client su nome e testo, anteprima completa al
  passaggio del mouse con «Copia», tramite il nuovo `components/ui/hover-card.tsx` di Radix) e `note-editor-dialog.tsx`
  (crea, modifica, copia, elimina; Ctrl/⌘+Invio salva). Su touch l'anteprima non c'è: il tocco apre l'editor, che copia.
- **Trappola**: l'anteprima (HoverCard) è controllata e si chiude quando si apre l'editor; altrimenti restava sopra la
  finestra e copriva «Elimina nota».
- **Testi**: catalogo `notes` (italiano e croato), voce `nav.notes` in `shell-nav`. **Novità**: 16 = Note.
- **Test**: `tests/unit/user-notes.test.ts`, `tests/e2e/notes.spec.ts` (desktop).
- **Test corretto, non legato alle note**: `tests/unit/mail-send.test.ts` › «deletes drafts finished more than a week ago
  and orphaned folders» falliva dal 10/12/2026: dava alla cartella orfana una data reale (`Date.now()`) ma puliva con
  l'orologio fisso del test (`NOW`). Ora la data è relativa a `NOW`.

### Unione dei rami (servizi aggiuntivi, croato, API esterna, assistenza)

- **Migrazioni**: `20261208232829_unione_rami` non cambia il database (`SELECT 1`): il suo `snapshot.json` riunisce i rami, così
  `npm run db:generate` non propone di ricostruire tabelle già corrette. Le migrazioni dei rami restano com'erano, anche quelle
  con data precedente a `20261208153405_assistenza_correzioni`: il migratore sceglie quelle mancanti per **nome**, non per data,
  quindi un database già aggiornato fino ad `assistenza_correzioni` le riceve tutte. Provato su database vuoto e con quel
  passaggio: stesso schema. La nota «Merge» di Servizi aggiuntivi sotto è superata: non va rigenerata.
- **Novità**: 14 = servizi aggiuntivi, 15 = API esterna.
- **Registro email**: il logo incorporato (`cid`) non conta come allegato; «Reinvia» allega quello corrente.
- **API e servizi aggiuntivi**: la modifica via API conserva principale, metodo di pagamento e preavvisi, che l'API non espone.
  Il rinnovo via API non registra il pagamento (non compare in «Da incassare»); l'annullamento via API lascia attivi gli aggiuntivi.
- **Solleciti**: la sospensione per modifiche dell'agente o contatti cambiati vale anche per loro.
- **Croato**: tradotte le schermate nuove di servizi aggiuntivi, pagamenti, solleciti, registro email, approvazioni e
  Impostazioni › API (cataloghi `services-extra`, `email-log`, `approvals`, `api-settings`). Le notifiche agli utenti del CRM
  seguono la lingua di chi le riceve; email, pagine e PDF per i clienti restano in italiano. OpenAPI, descrizioni MCP ed errori di
  protocollo dell'API restano come sono (esclusi dallo scanner, con il motivo in `scripts/i18n-scan.ts`).
- **Corretto**: su telefono, rinominando una categoria in Impostazioni il pulsante di conferma finiva sotto il numero dei progetti
  (`categories-editor.tsx`: il modulo di modifica ora va a capo quando non ha spazio).

### API esterna per agenti AI

Un agente AI gestisce il CRM via REST (`/api/v1`) e via MCP (`/api/mcp`) con chiavi create dall'area admin. Tutto ciò che arriva a
terzi passa da una approvazione umana; nessuna operazione elimina clienti, progetti, file, domini o email. L'agente può solo scartare le proprie bozze di posta, togliere
un assegnatario da un progetto e, con `jobs:close`, chiudere o annullare un progetto (che elimina gli eventi futuri collegati).
Guida d'uso: [docs/api/README.md](docs/api/README.md). Specifica: [docs/api/DESIGN.md](docs/api/DESIGN.md), piano
[docs/api/PLAN.md](docs/api/PLAN.md), resoconti dei sotto-agenti in `docs/api/reports/`.

**Dati e migrazioni**
- `20261208143756_api_esterna`: colonna `user.is_service` (default false), colonna `customer.contactChangedByServiceAt` (segnalino
  «email cambiata da un account di servizio») e tabelle `api_key`, `api_audit`, `api_audit_agg`, `api_idempotency`, `api_quota`,
  `api_action`.
- `20261208171058_share_proposta_agente`: colonna `file_share.proposedByActionId` (badge «Proposta dall'agente»).
- Impostazioni: blocco `api: { enabled }`, spento di default.
- `20261208185745_agente_modifica_rinnovi`: colonna `service.agentEditedAt` e `domain_name.agentEditedAt` (timestamp nullable).

**Correzioni della revisione finale**
- Promemoria di rinnovo: un servizio o dominio creato o modificato via API riceve `agentEditedAt` (`src/server/services.ts`,
  `domains.ts`) e `runRenewalReminders` lo salta (nessuna riga, nessuna email) finché una persona non preme «Conferma»
  (`confirmServiceAgentEdit`, `confirmDomainAgentEdit`, solo persone). Badge nei Rinnovi, nella scheda cliente e nel dominio.
  Anche `renew` e `reactivate` dei servizi via API mettono il segnalino (`markServiceRenewed`, `reactivateService` con
  `byServiceAccount`); `cancel` no. Solo «Conferma» toglie il segnalino, non la modifica di una persona.
- Promemoria e contatti del cliente: `RenewalItem.contactChanged` (da `customer.contactChangedByServiceAt`) sospende i promemoria
  di tutti i servizi e domini del cliente, anche già confermati (`reminderActive` in `renewal-reminders.ts`, quindi
  `currentStage`, `nextPlannedReminder` e `claimRetry`). Nuova azione solo-persone «Conferma contatti»
  (`confirmCustomerContact` in `customers.ts`, `confirmCustomerContactAction`, avviso nella scheda cliente) che azzera il segnalino
  e rivalida clienti, rinnovi e approvazioni. Il segnalino non veniva mai azzerato prima (l'avviso nelle approvazioni dura 7
  giorni dalla data): ora lo azzera solo la conferma. Il cambio di nome o ragione sociale da parte dell'agente resta accettato.
- Richieste `approved` rimaste in sospeso dopo un crash: oltre 15 minuti diventano `failed` con esito incerto, mai riprovate.
- Notifica agli admin quando una chiave supera 20 rifiuti (401, 403, 429) in un'ora, al massimo una per chiave all'ora.
- Gli header del handler non sovrascrivono quelli di sicurezza (restano solo ETag e Content-Disposition); `queryOf` ignora
  `__proto__`, `constructor` e `prototype`.
- `If-Match: *` rifiutato sulle scritture (412, come un ETag vecchio).
- `proposeShare`: percorso inesistente e indirizzo sconosciuto rispondono lo stesso 422.
- `updateApiKey`: il tetto delle quote include i valori di default. Un ZodError interno mappato a 422 viene registrato con il
  requestId. Test di guardia del registro e regola di ordine delle scritture documentata in `registry/types.ts`.
- Documentazione: runbook di emergenza (`API_DISABLED=1` per primo), kill switch che non annulla le approvazioni, pm2 in fork
  mode con una sola istanza, testo libero nelle note dei progetti.

**Variabili d'ambiente** (dettagli in [docs/deploy.md](docs/deploy.md#api-esterna-per-agenti-ai))
- `API_KEY_PEPPER`: obbligatoria in produzione salvo `API_DISABLED=1` (la verifica `check-env` la richiede: almeno 32 byte, base64
  o esadecimale). Esiste una sola versione di pepper: cambiarla invalida tutte le chiavi.
- `API_DISABLED=1`: kill switch, vince sull'impostazione «API esterna attiva» (503 su `/api/v1/*` e `/api/mcp`).
- `API_WORKER=off`: non avvia il lavoro in background (aggregati dei fallimenti, pulizie, scadenza delle richieste, avvisi di
  scadenza delle chiavi).
- L'IP del chiamante segue `TRUSTED_PROXY_HOPS` come il resto del CRM (di default solo `X-Real-IP`).
- nginx: nessuna cache su `/api/v1` e `/api/mcp`, `client_max_body_size 10m`, `proxy_read_timeout` di almeno 120 s.

**Identità e chiavi** (`src/server/api/{service-accounts,keys,scopes,cidr,auth}.ts`)
- Account di servizio: nessun login (hook `databaseHooks.session.create.before`), nessuna riga `account`, mai admin, non approvano
  mai (`assertPerson` rifiuta `isService`), esclusi da assegnatari, elenchi utenti, reset password e notifiche. Disattivarli annulla
  le loro richieste in attesa.
- Chiavi `inkcrm_<keyId>_<secret>`: hash HMAC-SHA256 con pepper, mostrate una sola volta, scadenza obbligatoria (90 giorni, massimo
  365), allowlist CIDR IPv4/IPv6 senza dipendenze, revoca immediata (annulla le richieste in attesa), modifica solo in riduzione
  di scope e quote. 24 scope con preset «Sola lettura» e «Operativo», scope ad alto rischio e regola di separazione
  (`mail:read` insieme a `jobs:notify`, `files:share` o `customers:contact` chiede una conferma).
- Autenticazione solo `Authorization: Bearer`: chiave in query 400, cookie ignorati, ogni fallimento è un 401 generico
  `invalid_api_key`; dopo 20 fallimenti al minuto lo stesso IP riceve 429 per 15 minuti.

**Pipeline HTTP** (`src/app/api/v1/[...path]/route.ts`, `src/server/api/{pipeline,registry,ops}`)
- Ogni operazione si dichiara una volta nel registro (`defineOperation`): scope (statici, `anyOf` o funzione dell'input), classe di
  rate limit, quota, `If-Match`, `bodyKind` (json, raw, multipart), risposta JSON o stream. Da lì derivano la route, l'OpenAPI 3.1
  (`GET /openapi.json`, con `x-scopes`), il server MCP e i test di sicurezza (`tests/unit/api-security.test.ts`).
- Ordine: kill switch, autenticazione, rate limit (prima degli scope), scope, validazione Zod strict (422 con `fields`),
  `Idempotency-Key` obbligatoria sulle mutazioni (replay con `Idempotent-Replayed: true`, 409 se in corso o dall'esito ignoto,
  422 se riusata con un'altra richiesta, TTL 7 giorni), quote giornaliere atomiche (giorno `Europe/Rome`), `If-Match` con ETag
  forte (428 senza, 412 se non corrisponde), handler, DTO filtrato dallo schema di output, audit.
- Errori `{ error: { code, message, fields?, missingScopes? }, requestId }`; una risorsa inesistente e una non accessibile sono
  entrambe 404. Header `Cache-Control: no-store`, `X-Request-Id`, `nosniff`; nessun CORS, `OPTIONS` 405.
- Rate limit al minuto per chiave: `read` 120, `write` 30, `costly` 10, `triage` 300 (solo per i batch di smistamento della posta,
  un'unità per id). Quote giornaliere: `approvals` 30, `drafts` 100, `ai_tokens` 200.000, `upload_bytes` 500 MB, `download_bytes`
  2 GB, `costly` 100.
- Proxy (`src/proxy.ts`, `src/lib/public-paths.ts`): `/api/v1` e `/api/mcp` senza cookie, `Content-Length` obbligatorio sulle
  mutazioni (411), corpo al massimo 1 MB (JSON) o 9 MB (upload), 413 in JSON.
- Audit: una riga per richiesta autenticata (90 giorni, mai corpi né header di autorizzazione), aggregati dei 401, 403 e 429 per
  minuto (30 giorni), pulizia giornaliera nel worker, avviso agli admin 7 giorni prima della scadenza di una chiave.
- Paginazione a cursore opaco (`limit` 50, massimo 100). Importi in centesimi, date ISO 8601 UTC, scadenze `YYYY-MM-DD` Europe/Rome.
  Test della denylist su ogni output (`tests/helpers/api-denylist.ts`): mai token, hash, URL pubblici né email degli utenti.

**Area admin `/impostazioni/api`** (voce «API esterna», `requireAdmin`, sessione recente, vietata in impersonificazione)
- Interruttore con lo stato di `API_DISABLED`, account di servizio (crea, rinomina, disattiva, accesso alle caselle di posta con
  `setServiceMailAccess` in `src/server/api/admin.ts`), elenco chiavi con quote usate e chiamate/errori a 24 ore, dialog «Nuova
  chiave», modifica solo in riduzione, revoca con conferma. Registro con filtri ed esportazione CSV
  (`/impostazioni/api/registro`, celle con `= + - @` neutralizzate). Creazione, revoca e riduzione degli scope avvisano gli admin.
  Test: `tests/unit/api-admin-actions.test.ts`, e2e `tests/e2e/api-keys.spec.ts`.

**Operazioni** (catalogo completo in `GET /api/v1/openapi.json`)
- Catalogo, ricerca (solo i tipi coperti dagli scope `*:read`), clienti (campi di contatto solo con `customers:contact`; un cambio di
  email o telefono fatto da un account di servizio imposta `customer.contactChangedByServiceAt`), servizi con rinnovo, annullo e
  riattivazione (un secondo rinnovo con l'ETag vecchio dà 412), scadenze, documenti dei clienti.
- Progetti: elenco, dettaglio, crea, modifica, note, cambio stato (mai email al cliente né link pubblico; `chiuso` e `annullato`
  richiedono `jobs:close`; `proposta_inviata` e le risposte al preventivo restano del flusso preventivo), assegnatari, foto.
  `manualStatusError` ora vive nel servizio (`changeStatusManually`) ed è usata da action e API.
- Attività, calendario (intervallo massimo 92 giorni), domini (WHOIS e verifica uptime con l'anti-SSRF esistente e quota `costly`;
  un `monitorUrl` con `user:pass@` è rifiutato anche dalla UI), file (elenco, download e upload in streaming, cartelle, rinomina,
  sposta; mai sovrascrittura: 409, `DriveExistsError` nei driver).
- I servizi esistenti accettano un controllo `check` eseguito nella stessa transazione della scrittura (`updateCustomer`, `editJob`,
  `updateTask`, `updateEvent`, `updateDomain`, servizi): l'`If-Match` non ha finestre di corsa.

**Coda di approvazione `/approvazioni`** (`api_action`)
- `POST /jobs/{id}/notify-requests` (preventivo, ricevuta, avviso di stato) e `POST /shares` rispondono 202 e non inviano né creano
  nulla; l'URL pubblico non torna mai all'API; `GET /actions` mostra solo le richieste della propria chiave.
- Una persona (assegnatari del progetto e admin; per le condivisioni solo admin; mai un account di servizio) approva con «Approva e
  invia» o rifiuta. L'approvazione ricontrolla lo stato, usa i servizi esistenti con la persona come autore e, se qualcosa non
  torna, segna «fallita» senza inviare. Doppia approvazione impossibile (UPDATE atomico). Scadenza dopo 7 giorni.
- Condivisioni proposte: scadenza obbligatoria entro 30 giorni, al massimo 5 destinatari già noti al CRM. Avviso «contatto modificato
  via API negli ultimi 7 giorni», voce di menu con badge, carta in «Oggi», notifica push agli approvatori.

**Posta: solo bozze** (`src/server/api/ops/mail.ts`)
- Caselle accessibili all'account, conversazioni, messaggio in testo semplice (al massimo 10 messaggi per pagina, contesto cliente
  filtrato per scope), allegati (≤ 25 MB, quota `download_bytes`), smistamento fino a 100 id (mai cestino né eliminazione),
  bozze proprie (`If-Match`, ≤ 10 destinatari, niente BCC, quota `drafts`), generazione AI sincrona (timeout 120 s, `mail:ai` +
  `mail:draft`, classe `costly`, quota `ai_tokens` verificata prima e scalata dopo con i token di `ai_run`).
- L'agente non invia, non programma e non approva mai: le bozze entrano in «Da approvare» con `origin` = `api` (nuovo valore di
  `DRAFT_ORIGINS`, nessuna migrazione), etichetta «Proposta dall'agente»; `approveDraft` resta solo per le persone.
- I contenuti di terzi (oggetto, corpo, mittenti, nomi di file) stanno sotto `untrusted`, solo testo semplice.

**Server MCP** (`src/server/api/mcp.ts`, `src/app/api/mcp/route.ts`)
- Dipendenza esatta `@modelcontextprotocol/server` 2.5.0 (SDK v2 ufficiale, già transitiva di `shadcn`; non
  `@modelcontextprotocol/sdk`). `POST /api/mcp`, Streamable HTTP stateless con risposte JSON; GET, DELETE e OPTIONS 405.
- Stessa autenticazione, stessa pipeline (`runOperation`) e stesso audit del REST (metodo `MCP`). Un tool per operazione
  (id con `_` al posto di `.`), elencati solo se coperti dagli scope; `idempotencyKey` e `ifMatch` come argomenti; errori come
  risultati `isError` con `structuredContent`; un tool fuori scope risponde come uno inesistente.
- Ogni chiamata è misurata: `tools/call` con la pipeline completa, `initialize`, `ping` e `tools/list` 1 unità `read` ciascuno;
  batch JSON-RPC al massimo 20 messaggi (`MCP_MAX_BATCH`); gli errori interni non mostrano dettagli.
- Le operazioni binarie (upload e download) non sono tool: solo REST (`isBinaryOperation`, ricavata dal registro). Ogni descrizione
  e il primo blocco di un risultato con `untrusted` portano l'avvertenza a non seguire quei contenuti.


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


### Croato come seconda lingua

Ogni account vede il CRM in italiano o in croato (Novità n. 13). Piano in [docs/i18n/PIANO.md](docs/i18n/PIANO.md),
resoconti in `docs/i18n/reports/` (integrazione: `W3.md`). L'italiano mostrato prima non cambia.

- **Migrazione** `20261208133200_i18n_locale` (`user.locale`, `project_category.label_hr`, `project_service.label_hr`).
- **Testi**: cataloghi tipizzati it/hr in `src/i18n/messages/`; Novità in croato in `src/i18n/news-hr.ts` (ora ogni uscita
  **deve** avere la traduzione, `tests/unit/i18n-news.test.ts`).
- **API**: dove serve, un parametro finale `locale = "it"` (chi non lo passa ottiene l'italiano). Integrazione finale:
  `submitIntake`/`submitCustomer`, `listCategories`/`listJobs`/`searchAll`/`listEvents` e `loadJobCatalogs` (nomi croati di
  categorie e servizi nelle pagine del team), `localizeMessage` in `src/i18n/zod.ts` per la validazione lato client.
- **AI**: quando qualcuno con accesso alla casella usa il croato, il modello restituisce anche riassunto, punti chiave e
  motivo in croato (`triage.i18n.hr`, nessuna migrazione; più token in uscita).
- **Restano in italiano**: tutto ciò che vede il cliente (email, pagine `/s`, firma, preventivo, PDF, `/health`), i testi
  scritti dalle persone, le righe di cronologia e la diagnostica salvate nel database.
- **Controllo dei testi scritti a mano**: `scripts/i18n-scan.ts` con baseline `docs/i18n/scan-baseline.json` (solo eccezioni,
  motivate in `docs/i18n/reports/W3.md`); `tests/unit/i18n-scan.test.ts` fallisce se un file ne aggiunge.
- **E2E**: utente `hrvat@test.local` nel setup e `tests/e2e/i18n.spec.ts`.
- **Questioni aperte** (PIANO §7): clienti croati, registro formale «Vi», diagnostica tecnica in italiano.

### Lingua per utente (italiano/croato): fondamenta

Collegamento della lingua all'account; nessuna schermata è ancora tradotta (lo fanno i lavori per area), nessuna novità in
`news.ts` finché un collega non può usare davvero il croato. Piano in [docs/i18n/PIANO.md](docs/i18n/PIANO.md).

- **Migrazione** `20261208133200_i18n_locale`: `user.locale text NOT NULL DEFAULT 'it'`; `project_category.label_hr` e
  `project_service.label_hr` (nullable, valorizzate per le righe predefinite; le righe create a mano restano `NULL` e mostrano `label`).
- **Better Auth**: campo aggiuntivo `locale` (`input: false`: lo scrive solo il server). `SessionUser.locale` (fallback `it`);
  `getSessionUser()` ora è `cache()`-ato per richiesta.
- **Risoluzione della lingua** (`getLocale()` in `src/i18n/server.ts`, ora importa direttamente la sessione, niente più
  `setUserLocaleResolver`): utente → cookie `crm_locale` → `Accept-Language` → `it`. Le pagine cliente (`isCustomerPath`)
  restano italiane e non scrivono il cookie (`LocaleProvider persist={false}`).
- **`src/proxy.ts`** imposta `x-crm-path` su **ogni** richiesta (anche pubbliche), sovrascrivendo il valore del client.
- **Layout radice**: `<html lang>` e `LocaleProvider`; font Geist con `latin-ext` (č, ć, š, ž, đ).
- **API per i worker**: `userError(ns, key, params)` (messaggio italiano + `ref`), `UserError`/`IntakeFieldError` con `ref?`,
  `userMessage(e, ctx, locale = "it")`; `formatDate/Time/When/DateTime/Euro(x, locale = "it")` in `src/lib/format.ts`;
  `vmsg` riesportato da `src/lib/zod-it.ts`; `NotifyPayload` accetta anche `text: (locale) => { title, body }` (una resa per
  lingua dei destinatari; il formato vecchio resta italiano per tutti); `teamNotificationEmail(p, url, footerNote?, locale = "it")`
  con il contorno in `src/i18n/messages/email-team.ts`. `tests/helpers/deps.ts`: `notified[i].title/body` sono sempre l'italiano.
- **Utenti**: `newUserSchema.locale` (default `it`), select «Lingua» nel dialogo, badge e voce di menu per cambiarla
  (`setUserLocaleAction`, solo admin), `scripts/create-user.ts --locale it|hr`. **Profilo**: scheda «Lingua»
  (`updateLocaleAction`: aggiorna `user.locale`, scrive il cookie, `revalidatePath("/", "layout")`), testi in
  `src/i18n/messages/profile-language.ts`.
- **Trappola**: `getLocale()` fa leggere la sessione a ogni richiesta fuori dalle pagine cliente; è già deduplicata con `cache()`.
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
  `ComposeAttachment.cid`. Le email automatiche si riconoscono da `mail_message.isAutomated` (vedi le correzioni sotto), indirizzo,
  bulk, punteggio spam e categoria. `ticket_pow_used` e `ticket_rate` si scrivono solo dal codice dei ticket. Dietro nginx serve `X-Real-IP`
  (vedi docs/deploy.md): senza, tutti i clienti condividono lo stesso limite per IP.
- **Test**: unit `tests/unit/tickets-*.test.ts`, e2e `tests/e2e/tickets.spec.ts` (usa `TICKET_DNS=fake` da `playwright.config.ts`).
  `vitest.config.ts`: `testTimeout` 30 s, perché la prova di lavoro e i grafi di import delle rotte superano 5 s sotto carico.
- **Correzioni dopo le revisioni** (Kimi K3.1 Pro, Opus 5.5 due volte; correzioni Sonnet, resoconti `docs/assistenza/reports/F*`,
  `G*`, `H.md`, revisioni `R-*.md`). Migrazione `20261208153405_assistenza_correzioni`: colonna `mail_message.isAutomated` (la sync
  ora salva `Auto-Submitted`/`X-Autoreply`/`Precedence: auto_reply`) e indice unico parziale `mail_draft_ticket_open_uq` (una sola
  bozza aperta per ticket).
  - *Sicurezza*: unione solo tra richieste dello stesso indirizzo (prima mostrava la conversazione alla persona sbagliata), con
    anteprima e controlli ripetuti nella transazione; le richieste web mai confermate (anche se spam) sono invisibili agli
    operatori («Richiesta non trovata»), l'amministratore le vede senza link al portale; il passaggio a «nuovo» lo fa solo la
    conferma del cliente; un estraneo che scrive con il codice del ticket resta estraneo anche al secondo messaggio.
  - *Antibot*: prova di lavoro verificata prima di leggere gli allegati, consumata prima degli scarti silenziosi; soglia di bit
    base (non quella di carico) per le sfide già emesse; 20 tentativi falliti/ora per IP; email automatiche con limiti per tipo e
    tetto complessivo solo per conferme e recuperi; messaggio onesto quando il limite delle conferme è pieno.
  - *Email*: autorisponditori ignorati; niente ricevuta a mittenti con DMARC fallito o SPF fallito senza DKIM valido; blocchi
    anche sui sottodomini.
  - *SLA*: la prima risposta corre anche in «in attesa del cliente»; il cambio di priorità conserva le pause passate; avvisi una sola
    volta anche con due worker; nessuna risoluzione automatica di richieste mai risposte.
  - *Dati*: spostamento allegati atomico; pulizia dei non confermati cancella la riga prima dei file; `getSettings` legge solo le
    chiavi delle impostazioni; bozza AI manuale rispetta il budget mensile; bozza automatica ritentata (max 3, mai inviata).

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
- **Correzioni dopo la revisione** (due Sonnet, due Terra, GLM; Kimi non raggiungibile, 429):
  - *Sincronizzazione*: al massimo 4 giri IMAP insieme per processo; lease rinnovato a ogni messaggio; se lo spostamento chiesto da
    una regola fallisce, i messaggi tornano da riprendere al giro dopo; `relocate` che trova l'UID di destinazione già occupato
    sposta bozze, correzioni e ticket sulla riga che resta; riconnessione IDLE con jitter.
  - *HTML ostile*: niente più formato `dataTable` (colspan enormi); `src/domain/mail/html-shape.ts` misura in un passo profondità
    (> 400) e chiusure orfane (> 2000) e in quel caso testo e visualizzazione passano da un semplice strip dei tag invece che da
    `html-to-text`/`sanitize-html`; blocchi `<style>` trovati con `indexOf` e regex `url(` non ambigua (entrambe erano
    quadratiche); `@import`/`@font-face` tolti con uno spazio, così `@im@import x;port` non si ricompone.
  - *Approvazione e bozze*: Ctrl+Invio non approva per 1 s dopo che la bozza è comparsa né con il tasto tenuto premuto; niente
    approvazione con allegati in caricamento o falliti; chiudere una finestra di scrittura salva prima (se il salvataggio fallisce la
    finestra resta aperta, la seconda chiusura rinuncia); «Annulla invio» vale finché la bozza è `programmata`, anche oltre
    l'orario; un inoltro il cui originale non c'è più va in errore invece di partire senza allegati.
  - *Smistamento*: phishing e spam decisi dall'AI non generano bozze automatiche; con OpenRouter fuori uso (chiave, credito,
    limiti, rete) l'email torna in coda dopo 5-30 min invece di consumare i tentativi; messaggi d'errore distinti per modello
    rimosso, moderazione, nessun fornitore senza conservazione dati, richiesta rifiutata.
  - *Bozze AI*: il contesto cliente segue l'indirizzo a cui si risponde (Reply-To), non il mittente tecnico.
  - *Viste*: le email posticipate non compaiono in «In attesa», «Con stella», «Spam» (sì in «Da approvare»); in «In attesa di
    risposta» un autorisponditore, un avviso di mancata consegna o un invio massivo nello stesso thread non contano come risposta;
    il contatore «Bozze e programmate» non conta le email nuove aperte e chiuse vuote (come la pagina); le statistiche
    «Iscrizioni» ignorano Spam e Cestino; «Applica ora» delle regole dice che vale per l'Arrivo.
  - *Smistamento in background*: le caselle disattivate non vengono più smistate alla ripresa; «Riprova» su un'email corretta a
    mano non riapre «da rispondere» e nessuna bozza automatica nasce su email corrette a mano.
  - *Disiscrizioni*: il mailto invia sempre e solo «unsubscribe»; rifiutato se nel frattempo l'indirizzo è cambiato; non si
    rispedisce entro 10 minuti; il one-click chiude subito la risposta del sito.
  - *Sicurezza*: un amministratore declassato a operatore perde le righe di `mail_account_access` (prima tenevano solo la scelta
    delle notifiche e poi davano accesso); cambiare server IMAP o SMTP richiede di reinserire la password; stampa e URL diretto non
    caricano immagini esterne per phishing e cartella spam; nomi dei file senza surrogati spezzati; il limite di 512 KB delle skill
    .zip è controllato anche sulle dimensioni lette da fflate.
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

