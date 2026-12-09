# Deploy in produzione (CloudPanel, pm2)

Runbook completo del CRM in produzione: prima installazione, deploy, rollback, backup e ripristino,
email, indirizzi, rotazione delle chiavi e controlli dopo il deploy.

Nel repository (pubblico) non ci sono indirizzi, utenti o segreti del server. Nei comandi:

| Segnaposto | Significato | Esempio |
| --- | --- | --- |
| `<dominio>` | indirizzo pubblico del CRM | `crm.example.it` |
| `<alias-ssh>` | alias in `~/.ssh/config` di chi fa il deploy | `crm-dataflow` |
| `<utente-sito>` | utente Linux del sito CloudPanel | `crm` |
| `<porta>` | porta dell'app (App Port del sito Node) | `3048` |

## Come è fatto

```
browser ──https──▶ nginx (vhost CloudPanel, Let's Encrypt)
                     └─▶ http://127.0.0.1:<porta> ── pm2 «inkarma-crm» ── node server.js (Next standalone)
                                                       ├─ .env               (configurazione e segreti, chmod 600)
                                                       └─ DATA_DIR           (crm.sqlite, uploads/, outbox/)
```

| Cosa | Dove (home dell'utente del sito) |
| --- | --- |
| App (la release) | `~/htdocs/<dominio>/` (`server.js`, `.next/`, `public/`, `drizzle/`, `assets/fonts/`, `scripts/`, `ecosystem.config.cjs`) |
| Configurazione | `~/htdocs/<dominio>/.env`, permessi `600`. Il deploy non la invia e non la sovrascrive mai |
| Dati | `~/crm-data/` (`DATA_DIR`): `crm.sqlite` (WAL), `uploads/`, `outbox/`. **Fuori** dalla cartella dell'app |
| Backup notturni | `~/backups/` (`crm-AAAA-MM-GG.sqlite`, `uploads-AAAA-MM-GG.tar.gz`, `backup.log`) |
| Archivi delle release | `~/crm-releases/` (`crm-<data>.tar.gz`, snapshot `pre-deploy-*.sqlite`, `CURRENT`, `PREVIOUS`) |
| Processo | pm2 dell'utente del sito, nome `inkarma-crm` (`pm2 status`, `pm2 logs inkarma-crm`) |

La build si fa **in locale** (il disco del server è quasi pieno) e sul server va solo la release:
circa 45 MB, 10 MB compressa. Niente `npm install` sul server e nessun binario nativo: la release
fatta su Windows gira su Linux (`deploy.sh` si ferma se trova un file `*.node`).

### Cosa contiene la release

`scripts/deploy.sh` assembla `release/` con:

- `.next/standalone/*` (server.js e i soli `node_modules` tracciati). I link simbolici di Turbopack
  (`.next/node_modules/<pacchetto>-<hash>`, su Windows giunzioni con percorso assoluto) vengono
  copiati come cartelle;
- `.next/static`, `public/` (serviti da `server.js`, non da nginx);
- `drizzle/`: le migrazioni, eseguite all'avvio da `cwd/drizzle`;
- `assets/fonts/`: i font Inter dei PDF;
- `ecosystem.config.cjs`;
- `scripts/backup.mjs` (backup e ripristino), `scripts/create-user.mjs` (creazione utenti) e
  `scripts/check-env.mjs` (controllo del `.env`). Sono JavaScript puro: sul server non ci sono
  `src/` né TypeScript;
- `RELEASE`: commit, data e sistema della build.

Vengono tolti `.env*` (una build con un `.env` locale lo copierebbe nello standalone) e
`package-lock.json`. `sharp` e `@img/*` sono esclusi dal tracciamento in `next.config.ts`
(`outputFileTracingExcludes`, chiave `next-server` per il server di produzione e `/*` per le
route): con `images.unoptimized` non servono, e su Windows portavano un `.node` per Windows.

### Come legge la configurazione

- `server.js` (Next standalone) fa `chdir` nella propria cartella e Next carica `.env` da lì
  all'avvio, prima di `instrumentation.ts`. Le variabili già nell'ambiente del processo hanno la
  precedenza. Verificato con la release: il controllo di produzione passa con i segreti solo nel `.env`.
- `PORT` e `HOSTNAME` fanno eccezione: `server.js` li legge **prima** di caricare `.env`. Per questo
  `ecosystem.config.cjs` legge `PORT` dal `.env` e lo passa a pm2 insieme a `HOSTNAME=127.0.0.1`
  e `NODE_ENV=production`.
- Le variabili `NEXT_PUBLIC_*` vengono scritte nel JavaScript al momento della build. Il CRM non ne
  usa nessuna lato browser: la chiave VAPID pubblica arriva al browser dal server, a runtime. Una
  prova di build con `NEXT_PUBLIC_VAPID_PUBLIC_KEY=<sentinella>` non lascia traccia in `.next/`.
  Quindi la build non ha bisogno di chiavi, e le chiavi si cambiano nel `.env` del server senza
  rifare la build. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` resta solo come ripiego lato server: lasciala vuota.
- All'avvio in produzione `instrumentation.ts` controlla la configurazione (`src/lib/env-check.ts`).
  Se manca qualcosa, il processo esce e `pm2 logs inkarma-crm` mostra righe `[config] ...` in italiano.

## Prima installazione

Servono: il dominio con il record DNS, l'accesso root al server per creare il sito, una porta libera
e (anche dopo) le credenziali SMTP.

### 1. DNS

Record `A` (e `AAAA` se c'è IPv6) di `<dominio>` verso il server. Se il DNS è su Cloudflare, il
record va **senza proxy** (nuvola grigia). Con il proxy, nginx vedrebbe come `$remote_addr`
l'indirizzo di Cloudflare: il limite ai tentativi di login diventerebbe uno per nodo Cloudflare e
gli IP registrati su firme e preventivi sarebbero sbagliati. Se il proxy serve davvero, configura
il modulo `realip` di nginx (`set_real_ip_from` con gli intervalli di Cloudflare,
`real_ip_header CF-Connecting-IP`) e lascia `TRUSTED_PROXY_HOPS` vuota.

### 2. Sito Node su CloudPanel (root)

```bash
ss -ltn | grep ':<porta> '          # nessuna riga = porta libera
clpctl site:add:nodejs --domainName=<dominio> --nodejsVersion=22 --appPort=<porta> \
  --siteUser=<utente-sito> --siteUserPassword='<password-lunga>'
clpctl lets-encrypt:install:certificate --domainName=<dominio>   # dopo che il DNS risponde
```

Da quel momento si lavora come `<utente-sito>`, mai come root. Aggiungi la tua chiave SSH in
`~/.ssh/authorized_keys` dell'utente del sito e, sul tuo computer, l'alias:

```
# ~/.ssh/config (sul tuo computer, non nel repository)
Host <alias-ssh>
  HostName <indirizzo-del-server>
  User <utente-sito>
  IdentityFile ~/.ssh/<chiave>
```

### 3. Node, pm2 e cartelle (utente del sito)

```bash
ssh <alias-ssh>
node -v                    # v22.x (>= 22.18): Node del sito, via nvm
npm install -g pm2         # se `pm2 -v` non risponde
mkdir -p ~/crm-data ~/backups ~/crm-releases && chmod 700 ~/crm-data ~/backups ~/crm-releases
```

### 4. Segreti

Generali una volta sola e conservane una copia nel gestore di password: senza `SECRETS_KEY` le
password dei clienti salvate nel database (anche nei backup) non si possono più leggere.

```bash
openssl rand -base64 32    # BETTER_AUTH_SECRET
openssl rand -base64 32    # SECRETS_KEY (deve essere esattamente 32 byte in base64)
```

Chiavi VAPID (notifiche push), sul tuo computer nella cartella del progetto:

```bash
npm run vapid              # Public Key → VAPID_PUBLIC_KEY, Private Key → VAPID_PRIVATE_KEY
```

### 5. `.env` sul server

`~/htdocs/<dominio>/.env`, poi `chmod 600 .env`:

```ini
# --- obbligatorie (il CRM non parte senza) ---
# NODE_ENV=production e HOSTNAME=127.0.0.1 li imposta ecosystem.config.cjs
PORT=<porta>
DATA_DIR=/home/<utente-sito>/crm-data
PUBLIC_BASE_URL=https://<dominio>
BETTER_AUTH_URL=https://<dominio>
BETTER_AUTH_SECRET=<openssl rand -base64 32>
SECRETS_KEY=<openssl rand -base64 32>

# --- notifiche push (senza: push disattivate, avvisi solo via email) ---
VAPID_PUBLIC_KEY=<chiave pubblica>
VAPID_PRIVATE_KEY=<chiave privata>

# --- email ai clienti (vedi «Attivare l'SMTP»; senza: ogni invio risulta «errore») ---
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
MAIL_FROM=

# --- indirizzi (senza: l'indirizzo si scrive a mano), vedi «Autocompletamento indirizzi» ---
GOOGLE_PLACES_API_KEY=

# --- sincronizzazione Google Calendar (senza: sezione del profilo «non configurato»), vedi «Google Calendar» ---
GOOGLE_CALENDAR_CLIENT_ID=
GOOGLE_CALENDAR_CLIENT_SECRET=

# --- API esterna per agenti AI: chiave dei hash delle chiavi API (obbligatoria, salvo API_DISABLED=1) ---
API_KEY_PEPPER=<openssl rand -base64 32>
# API_DISABLED=1   # spegne l'API esterna (vince sull'impostazione in Impostazioni → API)

# TRUSTED_PROXY_HOPS=   # vuota con nginx di CloudPanel: vedi sotto
```

| Variabile | Obbligatoria | Note |
| --- | --- | --- |
| `PORT` | sì | la App Port del sito; la legge `ecosystem.config.cjs` |
| `DATA_DIR` | sì | percorso assoluto, cartella esistente e scrivibile, **fuori** da `htdocs/<dominio>` |
| `PUBLIC_BASE_URL` | sì | `https://<dominio>`: link nelle email, QR stampati su ricevute ed etichette. **Non cambiarlo più**: i QR già stampati puntano lì |
| `BETTER_AUTH_URL` | sì | `https://<dominio>` (cookie di sessione `Secure`) |
| `BETTER_AUTH_SECRET` | sì | almeno 32 caratteri. Firma le sessioni e i link ICS del calendario |
| `SECRETS_KEY` | sì | 32 byte in base64. Cifra password e chiavi di cifratura dei clienti |
| `API_KEY_PEPPER` | sì, salvo `API_DISABLED=1` | almeno 32 byte in base64 o esadecimale (`openssl rand -base64 32`). Chiave dei hash delle chiavi API esterne: **non perderla né cambiarla**, altrimenti tutte le chiavi smettono di funzionare. Il controllo del deploy la richiede |
| `API_DISABLED` | no | `1` spegne l'API esterna (`/api/v1/*`, `/api/mcp` rispondono 503) e vince sempre sull'impostazione «API esterna attiva» |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | no | push. Il «subject» VAPID è l'email aziendale di Impostazioni (o `PUBLIC_BASE_URL`) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | no | lasciala vuota (solo ripiego lato server, non usata dalla build) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | no | email ai clienti e al team |
| `MAIL_TRANSPORT` | no | **non** impostarla in produzione: `outbox` scrive le email in `DATA_DIR/outbox` invece di spedirle |
| `TRUSTED_PROXY_HOPS` | no | da dove leggere l'IP del cliente, vedi sotto |
| `AUTH_RATE_LIMIT_DISABLED` | no | solo test e2e: in produzione il controllo la rifiuta |
| `GOOGLE_PLACES_API_KEY` | no | autocompletamento degli indirizzi, vedi [sotto](#autocompletamento-indirizzi-google-places). Mai con prefisso `NEXT_PUBLIC_` (il controllo la rifiuta) |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | no | sincronizzazione con Google Calendar, vedi [sotto](#google-calendar-sincronizzazione). Vanno impostate **insieme** (una sola dà errore al controllo); senza, la sezione del profilo dice «Non configurato» |
| `PLACES_TRANSPORT` | no | **non** impostarla: `fake` dà risposte finte ed è rifiutato dal controllo |

`TRUSTED_PROXY_HOPS` sceglie **una** fonte per l'IP del cliente (limite ai tentativi di login,
IP registrato su firme e risposte ai preventivi):

- **vuota** (CloudPanel): solo `X-Real-IP`, che nginx deve **sovrascrivere** con `$remote_addr`;
  `X-Forwarded-For` viene ignorato;
- `1`: l'ultima voce di `X-Forwarded-For`, aggiunta da nginx con `$proxy_add_x_forwarded_for`
  (`2` = c'è anche un CDN davanti a nginx); `X-Real-IP` viene ignorato;
- `0`: nessun proxy, nessuna intestazione considerata, IP sconosciuto.

Controllo del `.env` (stampa solo nomi e problemi, mai i valori), dal tuo computer:

```bash
DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh --check
```

Controlla tutto ciò che controlla l'avvio, più: `.env` con permessi 600, `PORT` presente,
`DATA_DIR` fuori dalla cartella dell'app, avvisi su push, SMTP e `MAIL_TRANSPORT=outbox`. Lo
stesso controllo parte da solo all'inizio di ogni deploy. Sul server, dopo il primo deploy:
`cd ~/htdocs/<dominio> && node scripts/check-env.mjs`.

### 6. nginx (CloudPanel → Sites → `<dominio>` → Vhost)

Il vhost Node di CloudPanel fa già da reverse proxy verso `127.0.0.1:<porta>`. Controlla e
aggiungi quanto segue (CloudPanel verifica la sintassi e annulla le modifiche errate).

**In cima al file, fuori dal blocco `server`** (contesto `http`): log senza token. I link
`/api/calendar/<token>`, `/s/<token>` e `/firma/<token>` sono credenziali e non devono finire
nell'access log. Il referer non viene registrato.

```nginx
map $request_uri $crm_log_uri {
  ~^/api/calendar/  "/api/calendar/[token]";
  ~^/s/             "/s/[token]";
  ~^/firma/         "/firma/[token]";
  default           $request_uri;
}
log_format crm_redacted '$remote_addr - $remote_user [$time_local] "$request_method $crm_log_uri $server_protocol" '
                        '$status $body_bytes_sent "$http_user_agent" $request_time';
```

**Nel blocco `server`:**

```nginx
  # sostituisce {{nginx_access_log}}: stesso file di CloudPanel (verifica con ls ~/logs/nginx),
  # formato senza token
  access_log /home/<utente-sito>/logs/nginx/access.log crm_redacted;

  # foto e scansioni fino a 8 MB (le server action accettano 9 MB). Le POST pubbliche
  # (/firma, /s, /login) restano limitate dall'app a 512 KB, con risposta 413.
  client_max_body_size 10m;
```

**Nel `location /`** devono esserci (il modello Node di CloudPanel le ha già: verifica):

```nginx
    proxy_pass http://127.0.0.1:<porta>/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;                       # SOVRASCRIVE quella del client
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
```

- `proxy_set_header X-Real-IP $remote_addr;` è indispensabile. Senza, Better Auth non conosce l'IP
  e il limite ai tentativi di login diventa un unico contatore condiviso (nei log: «Rate limiting
  could not determine a client IP»). E con `X-Real-IP` passata dal client chiunque potrebbe
  fingersi un altro IP.
- Non disattivare `proxy_request_buffering`: nginx deve inoltrare le POST con `Content-Length`,
  perché l'app rifiuta con 413 le POST pubbliche senza lunghezza (chunked).
- Non deve esserci un `location` per le estensioni statiche (`~* \.(css|js|png|…)$` con
  `expires max`) che serve file dalla cartella del sito: con lo standalone li serve Node
  (`/_next/static`, `public/`, `/serwist/sw.js`). Con quel blocco le pagine resterebbero senza
  JavaScript e si vedrebbero i file della release. Se c'è, toglilo.

### 7. Crontab dell'utente del sito (`crontab -e`)

```cron
SHELL=/bin/bash
# pm2 riparte al riavvio del server con i processi salvati (pm2 save lo fa il deploy)
@reboot . "$HOME/.nvm/nvm.sh" >/dev/null && pm2 resurrect >/dev/null
# backup notturno alle 03:15 (ora del server: date per il fuso), una riga di log per notte
15 3 * * * . "$HOME/.nvm/nvm.sh" >/dev/null && cd "$HOME/htdocs/<dominio>" && node --env-file=.env --disable-warning=ExperimentalWarning scripts/backup.mjs >> "$HOME/backups/backup.log" 2>&1
```

### 8. Primo deploy e amministratore

Dal tuo computer (Git Bash su Windows, o Linux):

```bash
DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh
# ... ultima riga: {"ok":true}
```

Poi crea l'amministratore sul server. Lo spazio iniziale tiene la password fuori dalla
cronologia di bash: cambiala comunque dal Profilo al primo accesso.

```bash
ssh <alias-ssh>
cd ~/htdocs/<dominio>
 node --env-file=.env --disable-warning=ExperimentalWarning scripts/create-user.mjs \
   --email <email> --name "<Nome Cognome>" --password '<password-provvisoria>' --role admin
```

Gli altri utenti si creano da **Impostazioni → Utenti**. Lo script serve anche per un
amministratore di emergenza (ruolo `admin` oppure `user` = Operatore). Esegue prima le migrazioni
e rifiuta un'email già presente.

Infine apri `https://<dominio>`, compila **Impostazioni** (dati aziendali con l'email aziendale,
che serve anche alle push) e segui la [checklist](#checklist-dopo-il-deploy).

## Deploy (aggiornamento)

```bash
DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh
```

1. `npm ci` (si salta con `DEPLOY_SKIP_INSTALL=1`);
2. controllo del `.env` sul server (`--check`): con errori, il deploy si ferma qui;
3. `npm run build` e assemblaggio di `release/`, con le verifiche: niente `*.node`, niente link
   simbolici, niente `.env`. `DEPLOY_SKIP_BUILD=1` reinvia la `release/` già pronta;
4. invio dell'archivio in `~/crm-releases/crm-<data>.tar.gz` (`tar | ssh`);
5. sul server: estrazione in `htdocs/<dominio>.staging`, poi snapshot del database
   (`~/crm-releases/pre-deploy-<data>.sqlite`, con il codice vecchio ancora attivo), poi
   sostituzione delle sole voci della release. `.env` e tutto il resto non si toccano. Infine
   `pm2 reload` (o `pm2 start` la prima volta) e `pm2 save`;
6. attesa di `/api/healthz` (fino a 30 s): stampa `{"ok":true}`, altrimenti errore e la release
   precedente resta disponibile per il rollback.

Le migrazioni del database partono da sole all'avvio. Si conservano gli ultimi 5 archivi e 5
snapshot (`DEPLOY_KEEP`). Chi ha l'app aperta durante il deploy vede «App aggiornata · Ricarica».

Conviene fare la build con Node 22, come il server: lo script avvisa se la versione locale è diversa.
Su Windows lo script gira in Git Bash; `.gitattributes` tiene i `.sh` con fine riga LF.

## Rollback

```bash
DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh --rollback
```

Riattiva l'archivio registrato in `~/crm-releases/PREVIOUS` (con un nuovo snapshot
`pre-rollback-*.sqlite`) e scambia `CURRENT` e `PREVIOUS`. Rilanciato, torna alla release annullata.

Il database **non** torna indietro da solo. Finora le migrazioni hanno solo aggiunto tabelle,
indici e colonne facoltative (nessun `DROP`), quindi il codice precedente funziona anche con il
database migrato.
Se invece la release annullata aveva cambiato dati o schema in modo incompatibile, ripristina lo
snapshot preso prima di quel deploy. Si perde ciò che è stato inserito dopo:

```bash
ssh <alias-ssh>
pm2 stop inkarma-crm
cd ~/crm-data && mkdir -p ../crm-data-old && mv crm.sqlite crm.sqlite-wal crm.sqlite-shm ../crm-data-old/ 2>/dev/null
cp ~/crm-releases/pre-deploy-<data>.sqlite ~/crm-data/crm.sqlite
pm2 start inkarma-crm && curl -fsS http://127.0.0.1:<porta>/api/healthz
```

## Backup e ripristino

`scripts/backup.mjs` usa solo Node (`node:sqlite`, nessun `sqlite3` necessario) e il `tar` di sistema:

- database: `VACUUM INTO` (copia coerente anche con il CRM acceso, WAL compreso), poi
  `PRAGMA integrity_check` sulla copia → `~/backups/crm-AAAA-MM-GG.sqlite`;
- allegati: `tar.gz` di `DATA_DIR/uploads` → `~/backups/uploads-AAAA-MM-GG.tar.gz`;
- rotazione: restano i **7 backup più recenti** più le **4 domeniche più recenti tra quelli più
  vecchi**. Sono al massimo 11 giorni e coprono circa 5 settimane. La data è quella di Roma. Gli
  altri file della cartella non vengono mai toccati;
- una riga di log per esecuzione, anche in caso di errore (exit 1):
  `[backup] 2026-12-03T02:15:00.000Z ok db=crm-2026-12-03.sqlite (276.0 KB, integrità ok) uploads=… conservati=11 rimossi=2`.

Controllo: `tail -n 3 ~/backups/backup.log` e `ls -lh ~/backups`. A mano:
`cd ~/htdocs/<dominio> && node --env-file=.env scripts/backup.mjs`. `BACKUP_DIR` nel `.env`
cambia la cartella.

I backup stanno sullo stesso disco del server: copiali anche altrove, per esempio ogni settimana
dal tuo computer:

```bash
scp '<alias-ssh>:backups/crm-*.sqlite' '<alias-ssh>:backups/uploads-*.tar.gz' ./backup-crm/
```

Il `.env` (soprattutto `SECRETS_KEY`) non è nei backup: tienine una copia nel gestore di password.

### Ripristino

Procedura provata in locale e in CI (`tests/deploy/simulate-deploy.sh`):

```bash
ssh <alias-ssh>
cd ~/htdocs/<dominio>
pm2 stop inkarma-crm                                       # lo script rifiuta se il CRM risponde
node --env-file=.env scripts/backup.mjs --restore latest    # oppure --restore 2026-12-03
pm2 start inkarma-crm
curl -fsS http://127.0.0.1:<porta>/api/healthz              # {"ok":true}
```

Il ripristino:

1. verifica l'integrità del backup scelto;
2. sposta `crm.sqlite`, `crm.sqlite-wal`, `crm.sqlite-shm` e `uploads/` attuali in
   `DATA_DIR/pre-restore-<data-ora>/`. Non cancella nulla, e un `-wal` vecchio non può finire
   applicato al database ripristinato;
3. copia `crm-<data>.sqlite` in `DATA_DIR/crm.sqlite` ed estrae `uploads-<data>.tar.gz`.

Dopo aver verificato l'app, elimina `DATA_DIR/pre-restore-*` per liberare spazio. Serve lo stesso
`SECRETS_KEY` del momento del backup.

## Attivare l'SMTP

Finché `SMTP_HOST` è vuoto, le email ai clienti non partono e la pratica mostra lo stato «errore»
con il motivo. Gli avvisi al team arrivano comunque via push.

1. In `~/htdocs/<dominio>/.env` compila `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS, 465 TLS),
   `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` (es. `Dataflow <assistenza@<dominio-aziendale>>`).
   Controlla che `MAIL_TRANSPORT` **non** ci sia.
2. `bash scripts/deploy.sh --check` dal tuo computer: nessun avviso SMTP.
3. Applica: `cd ~/htdocs/<dominio> && pm2 reload ecosystem.config.cjs --update-env` (Next rilegge
   `.env` solo all'avvio).
4. Prova: invia la ricevuta di una pratica di prova a un tuo indirizzo e controlla la cronologia
   della pratica («inviata») e la posta, anche lo spam.
5. Per la consegna, il dominio di `MAIL_FROM` deve autorizzare il server SMTP (SPF, DKIM).

## Autocompletamento indirizzi (Google Places)

Facoltativo. Con `GOOGLE_PLACES_API_KEY` il campo «Via» suggerisce gli indirizzi italiani; senza,
si scrivono a mano e nulla viene inviato a Google. Le richieste partono solo dal server
(`/api/places/*`, riservate agli utenti collegati, al massimo 30 ogni 10 secondi per utente): la
chiave non arriva mai al browser. Sono richieste `POST` con il testo nel corpo JSON, quindi gli
indirizzi digitati non finiscono nell'access log di nginx (che registra solo l'URL).

Nella console Google Cloud:

1. Crea (o scegli) un progetto, attiva la fatturazione e abilita **Places API (New)**.
2. **API e servizi → Credenziali → Crea chiave API**, una chiave dedicata al CRM.
3. Restrizioni consigliate della chiave:
   - **applicazione: indirizzi IP**, con l'IP pubblico di uscita del server (IPv4 e, se il server
     esce anche in IPv6, anche quello). Non usare la restrizione per referrer: le chiamate sono
     del server;
   - **API: limita la chiave** a «Places API (New)» soltanto.
4. In **Quote** imposta un limite giornaliero e in **Fatturazione → Budget e avvisi** un avviso di
   spesa. Prezzi e soglie gratuite: vedi il listino Google al momento dell'attivazione.
5. Metti la chiave nel `.env` del server, poi `pm2 reload ecosystem.config.cjs --update-env`.

Prova: in una nuova presa in carico scrivi una via nell'indirizzo del cliente: compaiono i
suggerimenti con la scritta «Google Maps». Se compare «Suggerimenti non disponibili», `pm2 logs
inkarma-crm` mostra `[places] Google Places HTTP <codice>` (403: restrizioni della chiave, API non
abilitata o fatturazione; 429: quota esaurita). Senza chiave, Impostazioni › Azienda lo segnala.

## Assistenza (ticket)

Modulo facoltativo: i clienti aprono richieste da `https://<dominio>/tickets`, le email della casella di supporto diventano
richieste e lo staff lavora da `/assistenza` (progetto in [assistenza/DESIGN.md](assistenza/DESIGN.md)).

1. **Casella**: crea in Posta (Posta › Impostazioni › Caselle) la casella di supporto, per esempio `supporto@<dominio-agenzia>`, e
   dai l'accesso a chi deve rispondere (chi ha accesso alla casella lavora sui ticket).
2. **Attivazione**: Impostazioni › Assistenza: scegli la casella, accendi «Assistenza attiva» e, se vuoi che le email nuove diventino
   richieste, «Le email nuove della casella diventano richieste» (il CRM importa solo la posta arrivata **dopo** l'accensione).
3. **nginx**: serve `proxy_set_header X-Real-IP $remote_addr;` (già nel vhost del punto 6). I limiti anti-abuso sono per IP:
   senza, tutti i clienti condividono lo stesso limite. `client_max_body_size 10m;` basta per i 9 MB del modulo.
4. **`TICKET_WORKER`**: lasciala vuota. Il worker gira nello stesso processo del sito (ingresso email ogni 20 s, SLA e pulizie ogni
   5 min); `TICKET_WORKER=off` lo spegne (utile solo su una seconda copia del sito che non deve leggere la casella).
   `TICKET_DNS=fake` è solo per i test e il controllo di deploy la rifiuta in produzione.
5. **Non indicizzato**: tutto il dominio manda `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` e `/robots.txt` vieta tutto,
   pagine pubbliche dei ticket comprese. È voluto: le richieste dei clienti non devono comparire nei motori di ricerca. I clienti
   arrivano al modulo da un link che metti tu sul sito dell'agenzia.
6. **Allegati**: i file dei ticket stanno in `$DATA_DIR/ticket-uploads/`, quindi sono già nel backup della cartella dati.
7. **Verifica**: apri `/tickets`, invia una richiesta di prova (la prova di lavoro richiede qualche secondo), conferma dal link
   ricevuto, rispondi da `/assistenza` e controlla che l'email arrivi con `[T-n]` nell'oggetto.

## Google Calendar (sincronizzazione)

Facoltativo. Ogni persona collega dal Profilo il proprio account Google: il CRM crea lì un calendario
«inKarma CRM» con gli appuntamenti assegnati e i promemoria, e le modifiche fatte da Google Calendar
in quel calendario tornano nel CRM (progetto in [google-calendar/design.md](google-calendar/design.md)).
Senza le due variabili la funzione è spenta: il profilo dice «Non configurato» e il worker non fa nulla.

Il CRM chiede un solo permesso, `calendar.app.created`: vede e modifica **solo i calendari che ha
creato lui**, mai il resto del calendario della persona. I token sono cifrati con `SECRETS_KEY`.

Nella console Google Cloud (account che resterà il proprietario del progetto, meglio aziendale):

1. Crea (o scegli) un progetto e abilita **Google Calendar API** (**API e servizi → Libreria**).
2. **Schermata di consenso OAuth** (in alcune versioni «Google Auth Platform → Branding / Pubblico»):
   - tipo di utente **Esterno**; scegli **Interno** solo se tutto il team è in un'organizzazione Google
     Workspace (allora non servono né verifica né avviso);
   - nome app, email di assistenza e dominio del CRM;
   - **Ambiti (scope)**: aggiungi `https://www.googleapis.com/auth/calendar.app.created` (più `openid` e
     `email`, che sono già di base);
   - pubblica l'app (vedi le trappole sotto).
3. **Credenziali → Crea credenziali → ID client OAuth**, tipo **Applicazione web**:
   - **URI di reindirizzamento autorizzati**: `https://<dominio>/api/google-calendar/callback`, **identico**
     a `PUBLIC_BASE_URL` più quel percorso (stesso schema, nessuno slash finale);
   - non servono «Origini JavaScript autorizzate».
4. Copia ID client e segreto client nel `.env` del server (`GOOGLE_CALENDAR_CLIENT_ID`,
   `GOOGLE_CALENDAR_CLIENT_SECRET`), poi `pm2 reload ecosystem.config.cjs --update-env`.

Trappole:

- **Refresh token a 7 giorni.** Con la schermata di consenso in stato **Testing** (e tipo Esterno) Google fa
  scadere i refresh token dopo **7 giorni**: dopo una settimana ogni collegamento passa a «Scollegato da
  Google: ricollega». Porta lo stato a **In production** (**Pubblica app**). Gli utenti di prova elencati in
  Testing servono solo per i primi tentativi.
- **«App non verificata».** Senza la verifica di Google, a ogni collegamento compare l'avviso «Google non ha
  verificato questa app»: si prosegue con **Avanzate → Vai a … (non sicura)**. Va bene per un team interno.
  Un'app non verificata ha un tetto di **100 utenti** complessivi.
- **Spunta del permesso.** Google permette di togliere la spunta di Google Calendar nella schermata di
  consenso: il CRM lo rileva e chiede di riprovare lasciandola attiva.
- **Redirect URI.** Se Google mostra `redirect_uri_mismatch`, l'indirizzo registrato non coincide con
  `PUBLIC_BASE_URL` + `/api/google-calendar/callback`.
- **Calendario ICS.** Chi collega Google deve togliere da Google Calendar l'iscrizione al link ICS del
  profilo, altrimenti vede ogni appuntamento due volte (la sezione del profilo lo ricorda).
- **Rotazione di `SECRETS_KEY`** rende illeggibili i token salvati: tutti devono ricollegare Google.

Prova: dal Profilo → **Collega Google Calendar**, scegli l'account e concedi il permesso: si torna al
profilo con «Google Calendar collegato», e entro un paio di minuti il calendario «inKarma CRM» compare sul
telefono. `pm2 logs inkarma-crm` riporta gli errori con il prefisso `[google-calendar`; mai token o codici.

## API esterna per agenti AI

Guida d'uso per chi configura l'agente: [api/README.md](api/README.md). Qui solo ciò che serve al server.

### Variabili

| Variabile | Cosa fa |
| --- | --- |
| `API_KEY_PEPPER` | segreto con cui si calcolano gli hash delle chiavi API (HMAC-SHA256). **Obbligatoria** in produzione, salvo `API_DISABLED=1`: il controllo del deploy (`scripts/check-env.mjs`, `src/lib/deploy-env.ts`) rifiuta il `.env` senza, o con meno di 32 byte. Si genera con `openssl rand -base64 32` (anche esadecimale: `openssl rand -hex 32`). Conservala nel gestore di password |
| `API_DISABLED` | `1` spegne l'API: `/api/v1/*` e `/api/mcp` rispondono 503. Vince sempre sull'impostazione «API esterna attiva» (kill switch di emergenza) |
| `API_WORKER` | `off` non avvia il lavoro in background dell'API (scrittura al minuto degli aggregati dei fallimenti, pulizia giornaliera del registro a 90 giorni e delle richieste di idempotenza a 7, scadenza delle richieste di approvazione dopo 7 giorni, avviso agli admin 7 giorni prima della scadenza di una chiave). Lasciala vuota; serve solo su una seconda copia del sito che non deve scrivere |

**Il pepper non si cambia.** Il codice conosce oggi una sola versione (`pepperVersion` = 1, `src/server/api/keys.ts`) e non ha una
procedura di rotazione: cambiare `API_KEY_PEPPER` rende invalide **tutte** le chiavi, che vanno ricreate una a una dalla pagina
admin. Il valore va quindi anche nei backup del `.env`. Si cambia deliberatamente solo se il database è stato copiato da
terzi (vedi «Chiave compromessa» in [api/README.md](api/README.md#12-chiave-compromessa-cosa-fare)); per una chiave sola basta
la revoca. Una versione nuova del pepper richiederebbe una modifica al codice (`getPepper`, colonna `pepperVersion`).

### Primo rilascio: API presente ma spenta

Decisione per il primo rilascio dell'API esterna:

- nel `.env` del server si aggiunge `API_KEY_PEPPER`, generata **sul server** con `openssl rand -base64 32`. Non va stampata in
  log o chat né messa nel repository, e va conservata al sicuro: cambiarla invalida tutte le chiavi;
- `API_DISABLED` **non** si imposta;
- l'API resta comunque spenta perché l'interruttore «API esterna attiva» (Impostazioni → API) è spento in partenza.

Prima che un amministratore la accenda:

1. aggiungere al vhost il blocco `location` descritto sotto, in [nginx](#nginx-per-lapi);
2. lasciare pm2 in **fork mode con 1 istanza** (vedi sotto);
3. provare l'API con un client MCP vero.

### Un solo processo (pm2 in fork mode)

Rate limit, blocco dopo i fallimenti di autenticazione, aggregati dei fallimenti e le notifiche di anomalia stanno **in memoria
del processo**. pm2 deve quindi girare in **fork mode con 1 istanza** (è la configurazione di `ecosystem.config.cjs`: nessun
`instances` e nessun `exec_mode: "cluster"`). Non passare mai a `pm2 scale` o al cluster: con due processi i limiti raddoppiano
e ogni processo ha i suoi contatori.

### Emergenza

Prima cosa: `API_DISABLED=1` nel `.env` e `pm2 restart ecosystem.config.cjs --update-env`. Non serve nessun login. Revoca delle
chiavi, disattivazione dell'account di servizio e interruttore nelle impostazioni richiedono invece un login di meno di 15
minuti fa. Il kill switch **non annulla** le richieste di approvazione `pending`: una persona le rifiuta da `/approvazioni`.
Dettagli in [api/README.md](api/README.md#12-chiave-compromessa-cosa-fare).

### Promemoria di rinnovo

Servizi e domini scritti dall'API non fanno partire i promemoria automatici ai clienti finché una persona non preme «Conferma»
(migrazione `agente_modifica_rinnovi`, colonna `agentEditedAt`). Dopo il deploy i servizi e i domini già presenti non hanno il
segnalino: i loro promemoria continuano come prima.

### nginx per l'API

Le regole sono le stesse del vhost del punto 6, con questi punti in più per `/api/v1/` e `/api/mcp`:

```nginx
  location ~ ^/api/(v1/|mcp$) {
    proxy_pass http://127.0.0.1:<porta>;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;                       # SOVRASCRIVE quella del client
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_cache off;                # mai in cache: le risposte sono per chiave e portano Cache-Control: no-store
    proxy_buffering off;            # i download (file, allegati) passano in streaming, senza file temporanei di nginx
    proxy_read_timeout 150s;        # POST /api/v1/mail/drafts/generate dura fino a 120 s
    client_max_body_size 10m;       # upload fino a 9 MB (più la busta multipart)
  }
```

- **Nessuna cache**: non mettere `proxy_cache`, `fastcgi_cache` o regole CDN su `/api/v1` e `/api/mcp`. Se c'è un CDN davanti,
  imposta «Bypass cache» per quei percorsi.
- **Limiti del body**: l'app accetta 1 MB per il JSON e **9 MB** per gli upload (`POST /api/v1/files/upload`, raw, e
  `POST /api/v1/jobs/{id}/attachments`, multipart: le foto arrivano a 8 MB). `client_max_body_size 10m;` basta; un valore più
  basso fa rispondere nginx con un 413 in testo semplice, non JSON.
- **`Content-Length` obbligatorio** sulle mutazioni (411 senza). Non disattivare `proxy_request_buffering`: nginx deve inoltrare i
  corpi con la lunghezza, non chunked.
- **Streaming**: `proxy_buffering off` evita che nginx accumuli un download intero prima di inoltrarlo. Con il buffering attivo
  funziona lo stesso, ma usa disco e ritarda il primo byte.
- **IP del chiamante**: l'API legge l'IP con la stessa regola del resto del CRM (`clientIp`, `src/lib/client-ip.ts`), per le
  allowlist CIDR, il blocco dopo 20 autenticazioni fallite al minuto, il Registro e `lastUsedIp`. Con `TRUSTED_PROXY_HOPS` vuota
  (il caso CloudPanel) conta **solo `X-Real-IP`**, che nginx deve sovrascrivere con `$remote_addr`; `X-Forwarded-For` è ignorato.
  Senza `proxy_set_header X-Real-IP $remote_addr;` l'IP è sconosciuto: una chiave con CIDR non funziona più (401) e tutti i
  chiamanti condividono lo stesso contatore dei fallimenti. Con `TRUSTED_PROXY_HOPS=1` o `2` conta invece `X-Forwarded-For`
  (vedi la tabella delle variabili).

### Verifica

```bash
# spenta (o chiave sbagliata): 503 / 401 in JSON, mai 404 di nginx
curl -si https://<dominio>/api/v1/me | head -1
# con una chiave: 200 e Cache-Control: no-store
curl -si https://<dominio>/api/v1/me -H "Authorization: Bearer $INKCRM_KEY" | grep -i -E '^(HTTP|cache-control|x-request-id)'
```

## Rotazione delle chiavi

Si modifica il `.env`, poi `pm2 reload ecosystem.config.cjs --update-env` nella cartella dell'app.

| Chiave | Conseguenze | Cosa fare |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | tutti gli utenti escono e rifanno il login. **Tutti i link ICS del calendario smettono di funzionare**: sono firmati con questa chiave | ognuno copia il nuovo link da Profilo e rifà l'iscrizione in Google/Apple Calendar, togliendo la vecchia |
| `SECRETS_KEY` | **le password e le chiavi di cifratura dei clienti già salvate non si possono più leggere** (e i collegamenti Google Calendar vanno rifatti), nemmeno dai backup. Non esiste uno strumento di ricifratura | non cambiarla. Se è compromessa, avvisa i clienti interessati. Conservala nel gestore di password |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | le iscrizioni push esistenti non valgono più: al primo invio il server le riconosce e le **cancella** | ogni utente riattiva le notifiche da Profilo su ogni dispositivo. Lascia vuota `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, oppure aggiornala allo stesso valore |
| `API_KEY_PEPPER` | **tutte le chiavi API smettono di funzionare** (401), nessuna procedura di rotazione | non cambiarla. Se il database è stato copiato, cambiala e ricrea le chiavi dalla pagina admin (vedi «API esterna per agenti AI») |
| `SMTP_PASS` | nessuna | aggiorna e ricarica |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | nessuna | in Google Cloud crea un nuovo segreto per lo stesso client, aggiorna, ricarica, poi elimina il vecchio |
| `GOOGLE_PLACES_API_KEY` | nessuna | crea la nuova chiave con le stesse restrizioni, aggiorna, ricarica, poi elimina la vecchia |
| `PUBLIC_BASE_URL` / dominio | i QR e i link già stampati o inviati puntano al vecchio indirizzo | non cambiarlo. Se proprio serve, tieni un redirect permanente dal vecchio dominio |

Le password degli utenti non dipendono da queste chiavi.

## Checklist dopo il deploy

Da fare a mano dopo la prima installazione e dopo i deploy che toccano le parti interessate.

**Server e nginx**

- [ ] `bash scripts/deploy.sh` termina con `{"ok":true}`; `pm2 status` mostra `inkarma-crm` online;
      `pm2 logs inkarma-crm --lines 50` senza `[config]` né errori.
- [ ] `https://<dominio>` ha un certificato valido e `http://` reindirizza a `https://`.
- [ ] **X-Real-IP falsificato**: dal tuo computer accedi con un'intestazione falsa:
      `curl -s -o /dev/null -w '%{http_code}\n' -H 'Origin: https://<dominio>' -H 'Content-Type: application/json' -H 'X-Real-IP: 203.0.113.7' -H 'X-Forwarded-For: 203.0.113.8' -d '{"email":"<email>","password":"<password>"}' https://<dominio>/api/auth/sign-in/email`
      (200). Poi, sul server, l'IP dell'ultima sessione deve essere il tuo, non `203.0.113.x`:
      `cd ~/htdocs/<dominio> && node --env-file=.env -e 'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.env.DATA_DIR+"/crm.sqlite",{readOnly:true});console.log(d.prepare("select ip_address from session order by created_at desc limit 1").get())'`.
      Nei log di pm2 non deve comparire «Rate limiting could not determine a client IP».
- [ ] **Upload grandi**: in una pratica allega una foto o una scansione di 5-8 MB: si salva (niente 413 di nginx).
- [ ] **Firma remota attraverso nginx**: invia il link di firma, apri `/firma/…` da un telefono
      fuori dalla rete dell'ufficio e firma. La firma viene registrata con l'IP del telefono.
      Un invio oltre 512 KB riceve 413 dall'app (non da nginx).
- [ ] **Log senza token**: dopo aver aperto un link `/s/…`, `/firma/…` e il feed del calendario,
      `grep -E '/(s|firma|api/calendar)/[A-Za-z0-9_-]{8,}' ~/logs/nginx/access.log` non trova nulla.
- [ ] Il primo backup notturno compare in `~/backups/backup.log` (o lancialo a mano una volta).

**App, da telefono**

- [ ] Login da telefono (Android e iPhone).
- [ ] Installazione della PWA: Android (Chrome → Installa app) e iOS (Safari → Condividi → Aggiungi
      a Home); si apre a schermo intero con icona e splash corretti.
- [ ] Push di prova da Profilo (su iOS solo dall'app installata) e **badge** sull'icona dell'app.
- [ ] Prima pratica di prova: ricevuta stampata **al 100%** (nessun «adatta alla pagina»), il QR
      si legge con la fotocamera e apre la pagina di stato `/s/…`.
- [ ] Stampa delle etichette: allineate al foglio.
- [ ] Firma su iPhone (in negozio e da link remoto).
- [ ] Chrome **non** propone di salvare la password del dispositivo del cliente (campo password in
      presa in carico, workspace RD).
- [ ] Iscrizione al calendario ICS da Profilo in Google Calendar e in Apple Calendar: gli
      appuntamenti compaiono.
- [ ] Email di prova (se l'SMTP è attivo) ricevuta e non in spam.
- [ ] Screenshot da archiviare: `/firma/…`, scheda cliente `clienti/[id]`, Impostazioni → Utenti,
      Regole, Messaggi.
- [ ] Annulla la pratica di prova (stato «Annullato»).

**Indirizzi** (prima volta, e dopo deploy che li toccano)

- [ ] `node scripts/check-env.mjs` nella cartella dell'app: nessun errore; l'avviso su
      `GOOGLE_PLACES_API_KEY` è quello atteso.
- [ ] Con la chiave Google: suggerimenti nell'indirizzo e scelta che compila i campi.
- [ ] L'informativa privacy nelle condizioni (Impostazioni → Condizioni) nomina Google. Se le
      condizioni erano state modificate a mano, il testo nuovo non entra da solo.

## Verifica locale della release (senza server)

Per provare la release prima di un deploy (Windows con Git Bash o Linux):

```bash
bash scripts/deploy.sh --local                    # build + release/, nessun SSH
mkdir -p .release-check/data
cat > release/.env <<'EOF'                        # simula il .env del server (release/ non è versionata)
DATA_DIR=../.release-check/data
PORT=3123
BETTER_AUTH_SECRET=<openssl rand -base64 32>
SECRETS_KEY=<openssl rand -base64 32>
BETTER_AUTH_URL=https://crm.example.it
PUBLIC_BASE_URL=https://crm.example.it
EOF
cd release
node scripts/check-env.mjs
node --env-file=.env scripts/create-user.mjs --email admin@example.it --name Prova --password prova-password-123 --role admin
PORT=3123 HOSTNAME=127.0.0.1 node server.js &
cd .. && SMOKE_URL=http://127.0.0.1:3123 SMOKE_ORIGIN=https://crm.example.it \
  SMOKE_EMAIL=admin@example.it SMOKE_PASSWORD=prova-password-123 node scripts/release-smoke.mjs
find release -name '*.node'                       # nessuna riga
```

`scripts/release-smoke.mjs` controlla healthz, login, file statici, sessione e un PDF (react-pdf
con i font). Prima di un nuovo `--local` togli `release/.env` (lo script la cancella comunque
ricreando `release/`).

In CI il job **Release Linux** fa lo stesso su Ubuntu con Node 22: build, nessun `*.node`, avvio
con un ambiente di produzione fittizio (segreti finti, URL https), smoke test. Poi esegue
`tests/deploy/simulate-deploy.sh`: deploy vero con `deploy.sh` verso un «server» finto (un `ssh`
che esegue i comandi in locale), con pm2 reale, controllo del `.env`, utente, backup, secondo
deploy, rollback e ripristino.

## Problemi frequenti

| Sintomo | Causa e rimedio |
| --- | --- |
| `pm2 logs` mostra `[config] …` e il processo riparte | `.env` incompleto: correggi come indicato, poi `pm2 reload ecosystem.config.cjs --update-env` |
| 502 da nginx | app ferma o su un'altra porta: `pm2 status`, `PORT` nel `.env` uguale alla App Port del sito |
| healthz non risponde dopo il deploy | `pm2 logs inkarma-crm --lines 100`; se serve `bash scripts/deploy.sh --rollback` |
| Pagine senza stile o JavaScript | un `location` statico nel vhost intercetta `/_next/static` (vedi nginx) |
| «Rate limiting could not determine a client IP» | manca `proxy_set_header X-Real-IP $remote_addr;` nel vhost |
| «Suggerimenti non disponibili» nell'indirizzo | chiave Google rifiutata o quota esaurita: righe `[places]` in `pm2 logs` (vedi «Autocompletamento indirizzi») |
| API esterna: 504 su «genera bozza» | `proxy_read_timeout` troppo basso: la generazione dura fino a 120 s (vedi «API esterna per agenti AI») |
| API esterna: chiave con CIDR sempre 401 | l'IP non arriva: manca `proxy_set_header X-Real-IP $remote_addr;` |
| Upload rifiutato con 413 da nginx | `client_max_body_size 10m;` mancante nel vhost |
| Disco pieno | `du -sh ~/backups ~/crm-releases ~/crm-data/pre-restore-* ~/.npm ~/.cache 2>/dev/null`; abbassa `DEPLOY_KEEP`, sposta i backup altrove |
| Dopo il riavvio del server il CRM è giù | manca `@reboot … pm2 resurrect` nel crontab, oppure `pm2 save` non è stato eseguito |
