# Dataflow CRM

CRM interno per il recupero dati (workspace **RD**) e le riparazioni (workspace **RE**): presa in
carico con ricevuta e QR, stati della pratica, preventivi con risposta del cliente, firma remota,
calendario con feed ICS, notifiche push e app installabile (PWA). Interfaccia in italiano.

Stack: Next.js 16 (App Router, output `standalone`), React 19, TypeScript, Tailwind v4 e
shadcn/ui, SQLite con `node:sqlite` e Drizzle, Better Auth, Serwist, web-push, nodemailer,
@react-pdf/renderer. Nessuna dipendenza nativa: la build fatta su Windows gira sul server Linux.

## Requisiti

- Node **22** (>= 22.18; il server usa 22.x) e npm.
- Su Windows: Git Bash per gli script `.sh` (deploy).

## Avvio in sviluppo

```bash
npm ci
cp .env.example .env
```

Nel `.env` compila almeno i due segreti, con valori di sviluppo diversi da quelli di produzione:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # BETTER_AUTH_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # SECRETS_KEY
```

Le altre voci hanno già valori adatti allo sviluppo (`DATA_DIR=./data`, URL su
`http://localhost:3000`). Senza `SMTP_HOST`, in sviluppo le email finiscono in `data/outbox/`. Le
notifiche push richiedono le chiavi VAPID: `npm run vapid`, poi copiale in `VAPID_PUBLIC_KEY` e
`VAPID_PRIVATE_KEY`.

```bash
npm run user:create -- --email admin@example.it --name "Admin" --password "password-lunga" --role admin
npm run dev                                   # http://localhost:3000
```

Il database (`data/crm.sqlite`) si crea e si migra da solo all'avvio.

## Utenti

- In sviluppo: `npm run user:create -- --email <email> --name "<Nome>" --password "<almeno 8 caratteri>" --role admin|user`
  (`user` = Operatore). Lo script è TypeScript eseguito direttamente da Node (>= 22.18), legge
  `DATA_DIR`, esegue le migrazioni e rifiuta un'email già presente.
- Nell'app: **Impostazioni → Utenti** (solo amministratori).
- In produzione: `node --env-file=.env scripts/create-user.mjs …` nella cartella dell'app (versione
  JavaScript inclusa nella release), vedi [docs/deploy.md](docs/deploy.md#8-primo-deploy-e-amministratore).

## Test

```bash
npx next typegen          # PRIMA di tsc su un checkout nuovo: genera i tipi delle route (LayoutProps, PageProps)
npx tsc --noEmit
npm run lint
npm test                  # unit (Vitest), tests/unit/
npx playwright install chromium webkit   # la prima volta
npm run test:e2e          # E2E (Playwright, progetti desktop e mobile): build + server su :3100 con dati in .e2e-data/
```

Gli E2E creano gli utenti di prova (`tests/e2e/global-setup.ts`), usano l'outbox per le email e
chiavi VAPID usa e getta. `npx playwright test --project=desktop` ne esegue uno solo; `E2E_PORT` cambia la
porta (predefinita 3100), per più checkout in parallelo.

Dopo una modifica a `src/db/schema.ts`: `npm run db:generate` e committa la nuova cartella in `drizzle/`.

## CI

GitHub Actions (`.github/workflows/ci.yml`) su ogni push e pull request:

- **Typecheck, lint, unit tests**: `npm ci`, `next typegen`, `tsc`, ESLint, Vitest;
- **E2E (desktop, mobile)**: Playwright con Chromium e WebKit (iPhone 13); in caso di errore il
  report si scarica dagli artifact del run;
- **Release Linux**: `scripts/deploy.sh --local` su Ubuntu con Node 22, verifica che la release
  non contenga file `*.node`, avvia `node server.js` con un ambiente di produzione fittizio e
  controlla healthz, login e PDF (`scripts/release-smoke.mjs`), poi simula un deploy completo
  con pm2 (`tests/deploy/simulate-deploy.sh`): deploy, backup, secondo deploy, rollback e ripristino.

## Deploy

Build in locale e invio della release al sito Node di CloudPanel con pm2:

```bash
DEPLOY_HOST=<alias-ssh> DEPLOY_DIR=htdocs/<dominio> bash scripts/deploy.sh
```

Il runbook completo è in [docs/deploy.md](docs/deploy.md): prima installazione, `.env`, nginx,
backup e ripristino, rollback, SMTP, rotazione delle chiavi e checklist dopo il deploy.

## Indirizzi (Google Places)

L'indirizzo del cliente ha caselle separate (via, civico, CAP, città, provincia) e, con una chiave Google, si compila con l'autocompletamento.

- `GOOGLE_PLACES_API_KEY`: Google Places, chiamato solo dal server. Senza, l'indirizzo si scrive a mano.
- `PLACES_TRANSPORT=fake`: suggerimenti finti, senza rete. Solo per sviluppo e test; il controllo pre-deploy lo rifiuta.

La messa in produzione (restrizioni della chiave Google) è in
[docs/deploy.md](docs/deploy.md#autocompletamento-indirizzi-google-places).

## Novità e changelog

- **Per chi usa il CRM:** `src/domain/news.ts`, in parole semplici. Chi ha novità non ancora lette le vede in una finestra all'apertura; l'elenco completo è alla pagina `/novita` (menu utente › Novità).
- **Per chi sviluppa:** [CHANGELOG.md](CHANGELOG.md), il changelog tecnico. Le regole per aggiornarli sono in [AGENTS.md](AGENTS.md).

## Struttura

```
src/app/          pagine e route (App Router); src/proxy.ts per i redirect al login
src/domain/       logica pura (codici, stati, regole, ICS, ...)
src/server/       servizi: fn(db, input, deps)
src/db/           schema Drizzle, client node:sqlite, migrazioni (cartella drizzle/)
src/pdf/          ricevuta, etichette, anteprima condizioni (react-pdf, font in assets/fonts)
scripts/          create-user.ts, deploy.sh, backup.mjs, check-env.ts, release-smoke.mjs
tests/            unit/, e2e/, deploy/
docs/             deploy.md, specifiche e piano (docs/superpowers/)
```
