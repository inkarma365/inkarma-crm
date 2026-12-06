# Modulo B — Monitor uptime ogni 5 minuti e worker in background (modello: gpt-6.2-sol, reasoning high)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §5.B; i tuoi file DESIGN §6 riga B.

## Obiettivo
Ogni 5 minuti il CRM controlla se i siti dei clienti sono online e se mostrano un errore (404, 500, 503,
pagina d'errore di WordPress, account sospeso…), conserva lo storico 30 giorni e avvisa il team.
Sostituisci lo stub `src/server/uptime.ts` (firme invariate) e crea `src/server/monitor-worker.ts`.
Codice esistente da leggere: `git show 7fb3fc4:src/server/shipping-worker.ts` (vecchio worker in-process
dello stesso progetto: timer, tick non sovrapposti, unref), `src/instrumentation.ts`, `src/server/notify.ts`,
`src/server/deps.ts`, `src/server/users.ts` (per trovare gli admin), `src/domain/defaults.ts` (`monitoring`).

## checkSite(url, opts?)
- `opts` (per i test): `allowPrivate`, `timeoutMs`, `lookup` (risoluzione DNS finta), `now`.
- Solo `http:`/`https:`, porte 80, 443, 8080, 8443. Risolvi l'host con `dns.lookup(all)`, rifiuta indirizzi
  privati, loopback, link-local, CGNAT, multicast, `::ffff:` mappati (salvo `allowPrivate`), poi **connettiti
  all'IP verificato** (opzione `lookup` di `http.request`, `servername` = host per SNI): niente DNS rebinding.
  Ripeti la verifica a ogni redirect (max 5; http→https consentito; URL relativi risolti).
- GET con `User-Agent: inKarmaCRM-Monitor/1.0`, `Accept: text/html,*/*`, `Accept-Encoding: gzip, deflate, br`
  (decomprimi con `node:zlib`), timeout complessivo 15 s su tutta la catena, corpo letto al massimo 256 KB
  (poi `destroy`). `responseMs` = tempo fino agli header della risposta finale.
- TLS: `rejectUnauthorized: true`; errori di certificato (`CERT_HAS_EXPIRED`, `ERR_TLS_CERT_ALTNAME_INVALID`,
  `DEPTH_ZERO_SELF_SIGNED_CERT`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `SELF_SIGNED_CERT_IN_CHAIN`) → `errore`
  con messaggio chiaro. Sulla risposta https finale leggi `getPeerCertificate()` → `sslExpiresAt`, `sslIssuer` (O o CN).
- Classificazione (DESIGN §5.B). Pagine d'errore nel corpo: lista esportata di marcatori **specifici**
  (WordPress «Error establishing a database connection», «There has been a critical error on this website»,
  «Briefly unavailable for scheduled maintenance», PHP «Fatal error:» / «Parse error:» a inizio riga o in `<b>`,
  cPanel «Account Suspended» / `suspendedpage`, nginx/Apache «502 Bad Gateway» / «503 Service Temporarily
  Unavailable» in `<title>`, pagine di parcheggio/cortesia di registrar noti). Evita falsi positivi: cerca nel
  `<title>` e nel testo solo se la pagina è piccola (< 20 KB) oppure con pattern molto specifici; scrivi test
  che dimostrano che un articolo di blog che *parla* di «Fatal error» resta `online`.
- Messaggi brevi in italiano: «Errore 404 (pagina non trovata)», «Errore 503 (servizio non disponibile)»,
  «Il sito non risponde (timeout 15 s)», «Dominio inesistente (DNS)», «Connessione rifiutata», «Certificato SSL
  scaduto», «Troppi redirect», «Errore del database (WordPress)», «Indirizzo non consentito (rete privata)».
- Non lancia mai: ogni errore diventa un `SiteCheck`.

## checkDomainNow(db, domainId, deps)
- URL = `monitorUrl ?? defaultMonitorUrl(name)`. Inserisce `domain_check`, aggiorna le colonne `site*`/`ssl*`
  (`siteStatusSince` solo al cambio di stato o se null; `siteFailures` 0 se online, altrimenti +1; i dati SSL
  restano i precedenti se questo controllo non ne ha letti).
- Avvisi (solo se `monitorEnabled`): quando `siteFailures` raggiunge `getSettings(db).monitoring.downAfterFailures`
  e `siteAlerted` è falso → `deps.notify({ userIds, title: "Sito non raggiungibile: <dominio>", body: "<errore> ·
  cliente <nome>", url: "/domini/<id>", tag: "site-<id>" })` e `siteAlerted = true`. Tornato online con
  `siteAlerted` vero → avviso di ripristino (se `alertOnRecovery`) con la durata del disservizio, `siteAlerted = false`.
  Destinatari: `monitoring.alertUserIds` filtrati sugli utenti esistenti non bannati, oppure tutti gli admin.
- Aggiornamento della riga atomico rispetto a controlli concorrenti dello stesso dominio (worker + «Controlla ora»):
  calcola i nuovi valori dentro una transazione rileggendo la riga.

## Worker — `startMonitorWorker(getDb, getDeps)` e funzioni di tick esportate per i test
- `runUptimeTick(db, deps, opts?)`: tutti i domini con `monitorEnabled`, concorrenza 8, errori di un dominio
  loggati senza fermare gli altri. `purgeOldChecks(db, now)`: elimina `domain_check` > 30 giorni.
- Pianificazione: primo giro 30 s dopo l'avvio; uptime ogni 5 min; `refreshDueWhois(db, deps)` (modulo A) e
  `runRenewalReminders(db, deps)` (modulo C) ogni 15 min; pulizia una volta al giorno. Timer `unref`, guardia
  `globalThis.__crmMonitorWorker` contro doppio avvio (HMR), un tick non parte se il precedente dello stesso
  tipo è in corso, `try/catch` per passo, log `[monitor]` sintetici (niente log a ogni controllo riuscito).
- `src/instrumentation.ts`: avvia il worker dopo le migrazioni, salvo `MONITOR_WORKER=off`.
- `playwright.config.ts`: aggiungi `MONITOR_WORKER: "off"` e `DOMAIN_LOOKUP: "off"` all'env del web server di test.

## Test (vitest)
Server `node:http` locale su 127.0.0.1 con `allowPrivate: true` (200, 301→200, catena di 6 redirect, 404, 503,
pagina WordPress «database», articolo che cita «Fatal error», corpo enorme, risposta lenta → timeout con
`timeoutMs` basso, gzip); SSRF (IP privati rifiutati senza `allowPrivate`, anche via redirect e via DNS che
risolve in privato); `checkDomainNow` su DB in memoria con `checkSite` finto iniettabile: transizioni,
`siteStatusSince`, soglia avvisi, nessun doppio avviso, ripristino, destinatari; worker con fake timers
(nessuna sovrapposizione, guardia doppio avvio, un passo che lancia non ferma gli altri); `purgeOldChecks`.
Per iniettare `checkSite` in `checkDomainNow` puoi aggiungere un parametro opzionale finale.
