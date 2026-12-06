# Domini, monitoraggio, servizi ricorrenti, promemoria e documenti — design

Stato: fondamenta pronte (schema, migrazione, helper, stub). I moduli A–E (e F1–F3 di `DESIGN-FILE.md`) li implementano agenti
diversi **in parallelo nella stessa cartella**: ognuno tocca solo i file elencati come suoi (§6).

CRM di inKarma (web agency: siti, marketing, SEO, automazioni), in produzione su `crm.inkarma.it`
(l'indirizzo vive solo nel `.env` del server: il repository non contiene indirizzi del server).

## 1. Obiettivi

1. Ogni cliente ha i suoi **domini**. Per ogni dominio, da RDAP/WHOIS e DNS: data di registrazione,
   scadenza, registrar, nameserver e chi gestisce il DNS (Cloudflare, Aruba…), record A/AAAA/MX.
2. **Monitoraggio** del sito ogni 5 minuti: online / errore (HTTP 4xx-5xx, pagina d'errore nota) /
   offline (DNS, connessione, timeout, TLS). Storico 30 giorni, uptime %, avviso al team.
3. **Email automatiche ai clienti** prima della scadenza (default 30 giorni prima) per il pagamento.
4. Per ogni cliente, **servizi ricorrenti** (hosting, email, spazio aggiuntivo, SSL, manutenzione…):
   prezzo, periodicità (mensile, bimestrale, trimestrale, semestrale, annuale, biennale, triennale),
   prossimo rinnovo, costo nostro (margine), totale annuo.
5. **Documenti del cliente** (preventivi, contratti, offerte, fatture): caricamento, elenco, download.
6. Pagina **Rinnovi** con tutto ciò che scade nei prossimi giorni, su tutti i clienti.

## 2. Stack e regole del progetto (valgono per tutti)

- Next.js 16 (App Router; **leggi `node_modules/next/dist/docs/` prima di usare API Next**, questa
  versione ha cambiamenti rispetto a quella che conosci), React 19, Drizzle su `node:sqlite`
  (sincrono: `.get()/.all()/.run()`), Tailwind 4 + shadcn (`src/components/ui`), zod 4
  (`@/lib/zod-it` per i messaggi in italiano), vitest, Playwright.
- **Node ≥ 22.18.** Sulla macchina di sviluppo il `node` di sistema è il 18: prima di ogni comando
  `export PATH=$HOME/.local/node22/bin:$PATH`.
- Interfaccia **tutta in italiano**, semplice, mobile-first (target tattili `min-h-11` su mobile come
  nel resto del codice), accessibile (label, `aria-*`, contrasto). Commenti nel codice in inglese
  come quelli esistenti.
- Errori per l'utente: `UserError` (`src/server/errors.ts`), messaggi in italiano. Server actions:
  `"use server"`, `requireUser()` / `requireAdmin()` da `@/lib/session`, input del browser trattato
  come non fidato (validazione zod), `revalidatePath` dopo le modifiche. Segui lo stile di
  `src/app/(app)/clienti/[id]/actions.ts` e `src/server/customers.ts`.
- Date "di calendario" = chiave giorno Roma `YYYY-MM-DD` (`src/domain/rome-time.ts`: `romeDateKey`,
  `addDaysKey`, `daysBetweenKeys`…). Istanti = colonne `timestamp_ms` (`Date`).
- Importi in **centesimi** interi, IVA esclusa (`src/domain/money.ts` `parseEuro`/`centsToInput`,
  `src/lib/format.ts` `formatEuro`).
- Dipendenze iniettabili (`Deps` in `src/server/deps.ts`: `now`, `mailer`, `notify`, `baseUrl`) per
  i test; in test `tests/helpers/deps.ts` (`testDeps`) e `tests/helpers/db.ts` (`createTestDb`).
- Niente rete nei test: le funzioni che vanno in rete accettano implementazioni finte.
- **Niente nuove dipendenze npm** salvo motivo forte (scrivilo nel resoconto).
- `CHANGELOG.md` e `src/domain/news.ts` li aggiorna l'orchestratore alla fine: **non toccarli**;
  nel tuo resoconto finale scrivi le righe da aggiungere.
- **Non fare commit**, non lanciare `next build` né i test e2e (altri agenti lavorano nella stessa
  cartella). Verifica con: `npx tsc --noEmit -p .`, `npx eslint <i tuoi file>`, `npx vitest run <i tuoi test>`.
  Errori di tipo in file non tuoi: segnalali, non correggerli.

## 3. Modello dati (già in `src/db/schema.ts`, migrazione `drizzle/*_domini_servizi`)

| Tabella | Cosa | Note |
| --- | --- | --- |
| `domain_name` (`domainName`) | dominio di un cliente | `name` unico, minuscolo ASCII/punycode (`normalizeDomainName`). Colonne WHOIS (`registrar`, `registeredAt`, `expiresAt`, `nameservers`, `dnsProvider`, `dns`, `whoisStatus`, `whoisSource`, `whoisCheckedAt`, `whoisError`) scritte **solo** dal modulo A; colonne monitor (`site*`, `ssl*`) **solo** dal modulo B; il resto (`managedByUs`, `renewalPriceCents`, `reminderEnabled`, `expiresAtManual`, `monitorEnabled`, `monitorUrl`, `notes`, `customerId`) dal CRUD (D1). |
| `domain_check` | un controllo uptime | cancellazione a cascata col dominio; tenuti 30 giorni |
| `service` | servizio ricorrente | `priceCents` per periodo, `period`, `nextRenewalAt` (giorno Roma), `cancelledAt` = cessato |
| `renewal_log` | storico rinnovi | "Rinnovato" sui servizi (D2) e scadenza dominio spostata in avanti (A) |
| `renewal_reminder` | email di promemoria | claim idempotente: unique (`customerId`,`dueDate`,`leadDays`,`itemsKey`) |
| `customer_document` | file del cliente | `${DATA_DIR}/uploads/customers/<customerId>/<uuid>.<ext>` |

Decisioni:
- **Il rinnovo di un dominio non è un `service`.** Il prezzo di rinnovo sta su `domain_name.renewalPriceCents`
  (annuale) e la data è la scadenza del dominio: una sola fonte per la data. `managedByUs = false`
  (dominio gestito dal cliente o da terzi): monitorato ma escluso da rinnovi e promemoria.
- **Scadenza effettiva** di un dominio: `effectiveExpiryKey()` (`src/domain/domain-expiry.ts`) =
  la più tarda tra registro e data manuale. Usarla ovunque, mai `expiresAt` da solo.
- **Elenco rinnovi**: `listRenewals(db, {fromKey,toKey,customerId})` (`src/server/renewals.ts`) è
  l'unica fonte per pagina Rinnovi, scheda cliente ed email: domini gestiti + servizi non cessati.
- Periodi: `src/domain/billing-period.ts` (`PERIOD_MONTHS`, `PERIOD_LABELS`, `SERVICE_KIND_LABELS`,
  `nextRenewalKey` con fine mese ancorato, `annualCents`, `effectiveLeadDays`, `daysUntil`).
- Impostazioni nuove (tipi e default già in `src/domain/defaults.ts`): `renewals` (`enabled`,
  `leadDays` [30], `shortPeriodLeadDays` 7, `sendHour` 9, `bccCompany`, `subject`, `body`) e
  `monitoring` (`alertUserIds` [] = tutti gli admin, `downAfterFailures` 2, `alertOnRecovery`).
  La validazione in `src/server/settings.ts` la aggiunge C.
- Permessi: tutti gli utenti vedono e modificano domini, servizi e documenti (come i clienti);
  eliminare un dominio, un servizio o un documento chiede conferma; le impostazioni sono solo admin.
  I prezzi e i costi sono visibili a tutti gli utenti (team piccolo).

## 4. Pagine e componenti

| Dove | Cosa | Modulo |
| --- | --- | --- |
| Menu «Domini» `/domini` | elenco di tutti i domini: stato sito (pallino), scadenza (badge: scaduto / entro 30 gg / ok), registrar, DNS, cliente; filtri (tutti, offline/errore, in scadenza ≤ 60 gg, non gestiti), ricerca; «Nuovo dominio» | D1 |
| `/domini/[id]` | dettaglio: dati WHOIS/DNS, stato sito con barra ultime 24 h e uptime 7/30 gg, SSL, impostazioni monitor, «Aggiorna dati WHOIS», «Controlla ora», modifica, elimina | D1 |
| Scheda cliente, riquadro «Domini» | `src/components/customer/domains-card.tsx` (`CustomerDomainsCard`) + aggiunta dominio | D1 |
| Scheda cliente, riquadro «Servizi e costi» | `services-card.tsx` (`CustomerServicesCard`): servizi + rinnovi domini, totale annuo, margine, «Rinnovato» | D2 |
| Menu secondario «Rinnovi» `/rinnovi` | rinnovi scaduti e prossimi 30/60/90 giorni, raggruppati per mese, totali, cliente senza email evidenziato | D2 |
| Scheda cliente, riquadro «Promemoria» | `reminders-card.tsx` (`CustomerRemindersCard`): email di rinnovo inviate/errori, «Invia di nuovo» | C |
| Impostazioni › «Rinnovi e monitoraggio» `/impostazioni/rinnovi` | testo email, giorni, ora, copia, destinatari avvisi, anteprima | C |
| Scheda cliente, riquadro «Documenti» | `documents-card.tsx` (`CustomerDocumentsCard`): caricamento, elenco, download, elimina | E |
| `/clienti` | pulsante «Nuovo cliente» (oggi i clienti nascono solo dalla presa in carico) | E |

I quattro riquadri sono già montati in `src/app/(app)/clienti/[id]/page.tsx` (stub che restituiscono
`null`): ogni agente riscrive solo il proprio file. Le voci di menu `/domini`, `/rinnovi` e `/file` sono già nel menu secondario di
`src/components/shell/nav-items.ts` (barra laterale; su mobile nel menu utente: la barra in basso ha posto per 4 voci).

## 5. Moduli e contratti

Gli stub con le firme esatte sono già nel codice: chi possiede il modulo li sostituisce **mantenendo
le firme esportate**; chi li usa programma contro quelle firme.

### A. Lookup WHOIS / RDAP / DNS — `src/server/domain-lookup/`

- `lookupDomain(name): Promise<LookupResult>`; `refreshDomainWhois(db, domainId, {now})`;
  `refreshDueWhois(db, {now}, limit?)`.
- RDAP via bootstrap IANA (`https://data.iana.org/rdap/dns.json`, cache in memoria 24 h); se il TLD
  non ha RDAP o RDAP fallisce → WHOIS porta 43 (server da `whois.iana.org` referral, cache; `.it` =
  `whois.nic.it`), parser per i formati comuni (gTLD «Registry Expiry Date», `.it` «Expire Date» e
  blocchi «Registrar»/«Nameservers», `.eu`, `.de` senza date, `.uk`…). DNS live con `node:dns`
  (`resolveNs`, `resolve4`, `resolve6`, `resolveMx`): i nameserver DNS vincono su quelli WHOIS se
  disponibili. `dnsProvider` dedotto dai nomi NS (tabella: cloudflare, aruba, register.it,
  godaddy/domaincontrol, awsdns, google, azure, ovh, siteground, hostinger, netsons, serverplan,
  keliweb, ionos/ui-dns, namecheap, dnsimple, vercel, netlify, wix, squarespace…; il proprio
  dominio NS come ripiego).
- Timeout per ogni passo (RDAP 10 s, WHOIS 10 s, risposta WHOIS max 64 KB), nessuna eccezione
  non gestita, messaggi in italiano in `whoisError`. `DOMAIN_LOOKUP=off` → nessuna rete,
  `whoisError = "Ricerca WHOIS disattivata"` (e2e).
- Policy di `refreshDueWhois`: mai controllato → subito; ok → ogni 7 giorni, ogni giorno se la
  scadenza effettiva è entro 45 giorni o passata; fallito → ritenta dopo 6 h. Al massimo `limit`
  (default 10) per chiamata, in sequenza, 1,5 s tra uno e l'altro (rate limit dei registri).
- Se la nuova `expiresAt` è più avanti della precedente (dominio rinnovato) → riga `renewal_log`
  (`itemKind "dominio"`, `fromDate`/`toDate` giorni Roma, `amountCents = renewalPriceCents`,
  `byUserId null`). Un lookup fallito **non** cancella i dati buoni precedenti.

### B. Monitor uptime e worker — `src/server/uptime.ts`, `src/server/monitor-worker.ts`

- `checkSite(url)`: GET con `node:http`/`node:https` (serve il certificato: `getPeerCertificate`),
  redirect seguiti (max 5, anche http→https), timeout totale 15 s, corpo letto al massimo 256 KB,
  User-Agent `inKarmaCRM-Monitor/1.0`. Classificazione: 2xx/3xx finale → `online`, salvo pagina
  d'errore riconosciuta nel corpo (es. «Error establishing a database connection», «There has been a
  critical error on this website», «Fatal error:», «Service Unavailable», «Account Suspended»,
  pagina di parcheggio del registrar…) → `errore`; 4xx/5xx → `errore` con `httpStatus`; DNS,
  connessione rifiutata, reset, timeout → `offline`; certificato non valido/scaduto → `errore`.
  Messaggi brevi in italiano. Protezione SSRF: solo http(s), porte 80/443/8080/8443, niente IP
  privati/loopback/link-local (anche dopo la risoluzione DNS e a ogni redirect).
- `checkDomainNow(db, id, deps)`: esegue il controllo, inserisce `domain_check`, aggiorna `site*`,
  `siteStatusSince` (solo al cambio di stato), `siteFailures`, `ssl*`; avvisi al team con
  `deps.notify` quando `siteFailures` raggiunge `monitoring.downAfterFailures` (una volta per
  disservizio: `siteAlerted`) e al ritorno online se `alertOnRecovery`. Destinatari:
  `monitoring.alertUserIds` o, se vuoto, tutti gli admin non bannati. URL della notifica
  `/domini/<id>`.
- `startMonitorWorker(getDb, getDeps)` avviato da `src/instrumentation.ts` salvo
  `MONITOR_WORKER=off` (impostalo in `playwright.config.ts` insieme a `DOMAIN_LOOKUP=off`): timer
  `unref`, un solo worker per processo (guardia su `globalThis`), tick che non si sovrappongono.
  Ogni 5 min: uptime di tutti i domini con `monitorEnabled` (concorrenza 8). Ogni 15 min:
  `refreshDueWhois` (A) e `runRenewalReminders` (C). Una volta al giorno: cancella `domain_check`
  più vecchi di 30 giorni. Un errore in un passo non ferma gli altri. Log con prefisso `[monitor]`.
  pm2 gira con una sola istanza; durante un reload due processi convivono per poco: l'uptime
  doppio è innocuo, i promemoria sono protetti dal claim (C).

### C. Promemoria di rinnovo — `src/server/renewal-reminders.ts` + impostazioni

- `runRenewalReminders(db, deps)`: no-op se `renewals.enabled` è falso o prima di `sendHour` (ora
  di Roma). Prende `listRenewals` da oggi a oggi + max(leadDays); considera solo voci con
  `reminderEnabled`. Per ogni voce, le soglie effettive sono
  `unique(leadDays.map(L => kind === "dominio" ? L : effectiveLeadDays(L, period, shortPeriodLeadDays)))`;
  la soglia applicabile è la **più piccola soglia ≥ giorni mancanti** (giorni mancanti ≥ 0: niente
  promemoria per voci già scadute). Una voce è già avvisata per quella soglia se compare negli
  `items` di una riga `renewal_reminder` dello stesso cliente, `dueDate` e `leadDays` con stato
  `inviata`, `in_invio`, `non_inviata_no_email` o `errore` con `attempts ≥ 3`.
- Raggruppa per (cliente, `dueDate`, soglia) → **una sola email per gruppo** con tutte le voci
  (elenco con importi, totale). Claim: `INSERT` con stato `in_invio`, `itemsKey` = `kind:id`
  ordinati uniti da virgola; conflitto sull'indice unico = già in carico, salta. Poi invio, poi
  `inviata`/`errore` (+`attempts`). Righe `errore` con `attempts < 3` e ultimo tentativo > 1 h fa
  vengono ritentate (claim con `UPDATE … WHERE status='errore' AND attempts=<n>`). `in_invio` più
  vecchia di 1 h → `errore` con `attempts = 3` (non si sa se è partita: non si reinvia da sola).
  Cliente senza email → riga `non_inviata_no_email` (niente invio).
- Testo: `renewals.subject`/`body` con `renderTemplate` (segnaposto `{{cliente}} {{azienda}}
  {{scadenza}} {{giorni}} {{elenco}} {{totale}}`); `{{elenco}}` una riga per voce
  «• Hosting — Piano Pro (esempio.it): 120,00 €» (senza importo se ignoto); `{{totale}}` somma dei
  noti. Bcc all'email aziendale se `bccCompany` (estendere `Mailer.send` con `bcc?: string`
  opzionale in `deps.ts` e `mailer.ts`, compatibile con l'esistente).
- `resendReminder(db, reminderId, deps, byUserId)` per «Invia di nuovo» (ricalcola le voci ancora
  non cessate e ri-invia, aggiornando la stessa riga).
- Validazione delle nuove impostazioni in `src/server/settings.ts` (`leadDays` 1–3 valori
  distinti 1–120, `shortPeriodLeadDays` 1–30, `sendHour` 0–23, testi con segnaposto ammessi come
  `templateText`, `alertUserIds` id di utenti esistenti, `downAfterFailures` 1–12) e pagina
  `/impostazioni/rinnovi` (link nella pagina Impostazioni) con anteprima dell'email su dati di esempio.

### D1. Domini (CRUD + UI) — `src/server/domains.ts`, `src/app/(app)/domini/**`, `domains-card.tsx`

- `createDomain`, `updateDomain`, `deleteDomain`, `listDomains(db, filter)`, `getDomain`,
  `domainUptime(db, id, now)` (uptime % 24 h/7 gg/30 gg e barre dell'ultimo giorno da
  `domain_check`). Nome normalizzato con `normalizeDomainName` (errore italiano se non valido,
  «Il dominio è già registrato per il cliente X» se duplicato). Dopo la creazione:
  `refreshDomainWhois` e `checkDomainNow` lanciati senza attendere (`void …catch(log)`), l'utente
  vede «Lettura dati in corso…».
- Ricerca globale (`src/server/search.ts`): anche per nome dominio → apre il dominio.

### D2. Servizi + Rinnovi — `src/server/services.ts`, `services-card.tsx`, `src/app/(app)/rinnovi/**`

- CRUD servizi, `markServiceRenewed(db, id, byUserId, now)` (sposta `nextRenewalAt` con
  `nextRenewalKey`, scrive `renewal_log`), `cancelService` (imposta `cancelledAt`), riattiva.
- Riquadro cliente: tabella servizi (tipo, descrizione, dominio, periodicità, prezzo, annuo,
  prossimo rinnovo con badge), riga per ogni dominio gestito (rinnovo annuale), **totale annuo**
  (somma `annualCents` + prezzi domini), margine se ci sono costi; servizi cessati nascosti dietro
  «Mostra cessati». Badge colore: scaduto (rosso), ≤ 30 gg (ambra), ok.
- `/rinnovi`: `listRenewals` con filtro 30/60/90/365 giorni + scaduti, raggruppati per mese,
  totale del periodo, link al cliente, azione «Rinnovato» per i servizi, indicatore «cliente senza
  email» e «promemoria disattivato».

### E. Documenti + Nuovo cliente — `src/server/customer-documents.ts`, `documents-card.tsx`, `src/app/api/customer-documents/[id]/route.ts`, `/clienti`

- Caricamento (server action o route POST con limite corpo, vedi `src/server/body-limit.ts`):
  PDF, JPG, PNG, WebP, DOCX, XLSX, ODT, ODS, TXT/CSV fino a 15 MB, verifica dei magic bytes
  (DOCX/XLSX/ODT/ODS = zip `PK\x03\x04`, controlla anche il contenuto atteso: `[Content_Types].xml`
  / `mimetype`), nome originale ripulito. File in `uploads/customers/<customerId>/<uuid>.<ext>`.
- Download con sessione: `Content-Disposition: attachment` (inline solo PDF e immagini),
  `nosniff`, CSP `sandbox` come `src/app/api/files/[id]/route.ts`; nome file originale con
  `filename*=UTF-8''…`.
- Categoria, titolo, data, importo, stato del preventivo (bozza/inviato/accettato/rifiutato),
  note; modifica dei metadati; eliminazione con conferma (cancella anche il file).
- «Nuovo cliente» su `/clienti` con lo stesso form di «Modifica cliente» (`createCustomer` esiste
  già in `src/server/customers.ts`), poi apre la scheda cliente.

## 6. Proprietà dei file (lavoro in parallelo)

| Modulo | File propri (crea/modifica solo questi) |
| --- | --- |
| A | `src/server/domain-lookup/**`, `tests/unit/domain-lookup*.test.ts`, `tests/fixtures/whois/**` |
| B | `src/server/uptime.ts`, `src/server/monitor-worker.ts`, `src/instrumentation.ts`, `playwright.config.ts` (solo env), `tests/unit/uptime*.test.ts`, `tests/unit/monitor-worker*.test.ts` |
| C | `src/server/renewal-reminders.ts`, `src/server/settings.ts`, `src/domain/settings-validation.ts`, `src/server/deps.ts` e `src/server/mailer.ts` (solo `bcc`), `src/components/customer/reminders-card.tsx`, `src/app/(app)/impostazioni/rinnovi/**`, `src/app/(app)/impostazioni/page.tsx` (solo il link), `src/components/settings/renewals-*`, `tests/unit/renewal-reminders*.test.ts`, `tests/unit/settings-renewals*.test.ts` |
| D1 | `src/server/domains.ts`, `src/app/(app)/domini/**`, `src/components/domain/**`, `src/components/customer/domains-card.tsx`, `src/server/search.ts`, `src/components/shell/search-command.tsx`, `tests/unit/domains*.test.ts` |
| D2 | `src/server/services.ts`, `src/app/(app)/rinnovi/**`, `src/components/service/**`, `src/components/customer/services-card.tsx`, `tests/unit/services*.test.ts`, `tests/unit/renewals*.test.ts` |
| E | `src/server/customer-documents.ts`, `src/app/api/customer-documents/**`, `src/components/customer/documents-card.tsx`, `src/components/customer/document-*.tsx`, `src/components/customer/new-customer-*.tsx`, `src/app/(app)/clienti/page.tsx`, `src/app/(app)/clienti/actions.ts` (nuovo), `tests/unit/customer-documents*.test.ts` |
| F1 | `src/server/files/**` tranne `types.ts` e `shares*`, `src/app/api/drive/**`, `src/proxy.ts` e `src/server/body-limit.ts` (solo se serve per i pezzi di upload), `.env.example`, `src/lib/env-check.ts`, `tests/unit/files-*.test.ts`, `tests/helpers/fake-webdav.ts` |
| F2 | `src/server/files/shares*.ts`, `src/app/t/**`, `src/app/api/t/**`, `src/lib/public-paths.ts` (+ suoi test), `tests/unit/shares-*.test.ts` |
| F3 | `src/app/(app)/file/**`, `src/components/files/**`, `tests/unit/files-ui-*.test.ts` |
| Orchestratore | `src/db/schema.ts`, `drizzle/**`, `src/domain/billing-period.ts`, `src/domain/domain-name.ts`, `src/domain/domain-expiry.ts`, `src/domain/defaults.ts`, `src/server/renewals.ts`, `src/app/(app)/clienti/[id]/page.tsx`, `nav-items.ts`, `CHANGELOG.md`, `src/domain/news.ts` |

Serve una modifica a un file non tuo (es. lo schema)? Non farla: descrivila nel resoconto finale.
