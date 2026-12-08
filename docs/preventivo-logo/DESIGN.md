# Logo ufficiale modificabile e preventivo su carta intestata con tracciamento apertura — design

Stato: progettato il 2026-12-08 su richiesta del titolare. Contratto per gli agenti che lo implementano.
Due parti indipendenti, da realizzare in quest'ordine: **A. Logo** (prerequisito della carta intestata),
**B. Link del preventivo, PDF su carta intestata e tracciamento apertura**.

## Situazione di partenza (verificata sul codice)

- Il logo esiste solo come file statico (`assets/brand/mark.svg`, `public/icons/mark.svg`, icone PWA
  generate da `scripts/render-icons.mjs`). **Né i PDF né le email mostrano un logo**: l'email ha una
  fascia colorata con il nome in testo (`src/server/email/layout.ts:134`, `brand.ts` «text only: no
  remote images»), i PDF (`src/pdf/receipt.tsx`) solo il nome azienda. L'header pubblico
  (`src/components/public/shell.tsx` `PublicHeader`) usa un'icona `Globe` generica.
- Le impostazioni sono righe JSON nella tabella `setting` (`src/server/settings.ts`,
  `src/domain/settings-validation.ts`, `src/domain/defaults.ts`, azioni in
  `src/app/(app)/impostazioni/actions.ts`, nav in `src/components/settings/settings-nav.tsx`).
- Il preventivo vive sul `job`: `quoteAmountCents`, `quoteDescription`, `quoteVersion`, `quoteSentAt`,
  `quoteResponse` (`src/db/schema.ts`). `sendQuote` (`src/server/quote.ts`) **sovrascrive** importo e
  descrizione a ogni revisione: le versioni precedenti non sono conservate.
- Il cliente vede e approva il preventivo su `/s/<publicToken>` (pagina di stato del progetto, token
  permanente, `src/app/s/[token]/`). L'email del preventivo usa `quoteTemplate` e `{{link}}` =
  `/s/<publicToken>` (`src/server/status.ts:116`).
- **Nessun tracciamento delle visite**: `loadPublicJob` è di sola lettura. Precedenti utili:
  `markWhatsAppClicked` (`src/server/status.ts:246`, primo click), `recordShareDownload`
  (`src/server/files/shares-download.ts:124`, log ip/UA + notifica al mittente).
- PDF: `@react-pdf/renderer`, immagini solo come data URL (`<Image src={dataUrl}>`), font Inter in
  `src/pdf/fonts.ts`. Email: nodemailer (`src/server/mailer.ts`), HTML a mano (`src/server/email/`).
- `note.authorId` è NOT NULL: gli eventi del cliente **non** vanno scritti come note.

---

# Parte A — Logo ufficiale modificabile

## Obiettivo

Un amministratore carica da **Impostazioni → Logo** il logo dell'agenzia. Il logo compare su:

1. PDF: scheda progetto (`receipt.tsx`), anteprima condizioni (`conditions-preview.tsx`), nuovo PDF
   del preventivo (parte B);
2. email ai clienti e al team (header di `renderEmail`);
3. pagine pubbliche: `/s/<token>`, `/firma/<token>`, `/t/<token>`, `/preventivo-<token>` (`PublicHeader`).

Senza logo caricato tutto resta com'è oggi (nome in testo): nessuna regressione.

**Fuori ambito:** favicon, icone PWA, splash e il marchio nella sidebar/login restano i file statici
(generarli da un upload richiede rasterizzazione e build; si cambiano con `scripts/render-icons.mjs`).
Niente colore brand modificabile in questa versione (`BRAND_COLOR` resta fisso).

## Formati e vincoli

- Solo **PNG e JPEG**: sono gli unici formati che `@react-pdf` `<Image>` e tutti i client email
  mostrano in modo affidabile. SVG rifiutato con messaggio chiaro («Carica un PNG (meglio con sfondo
  trasparente) o un JPEG: l'SVG non è supportato da PDF ed email»). WebP rifiutato (Outlook).
- Dimensione massima **1 MB**; lato minimo 64 px, lato massimo 4000 px; rapporto larghezza/altezza fra
  0,5 e 10 (un logo orizzontale o quadrato).
- Il tipo lo decidono i **byte** (magic number), non il MIME del browser, come in
  `customer-documents.ts`. Larghezza/altezza lette dall'header del file (PNG: chunk IHDR; JPEG: primo
  marker SOF0/SOF1/SOF2) con un parser puro senza dipendenze nuove: `src/domain/image-header.ts`
  (`readImageInfo(bytes): { mime: "image/png" | "image/jpeg"; width; height } | null`).
- PNG interlacciati (Adam7) e JPEG CMYK: rifiutare (react-pdf non li gestisce bene) con messaggio
  «Salva il logo come PNG non interlacciato o JPEG RGB». Il PNG IHDR byte 12 = interlace; per il JPEG
  il numero di componenti del SOF deve essere 1 o 3.

## Dati

Nuova tabella (il logo sta nel DB: entra nei backup del database, è visibile sia alla linea web sia al
worker che spedisce email, non dipende da `DATA_DIR` né da WebDAV):

```ts
// src/db/schema.ts
export const brandAsset = sqliteTable("brand_asset", {
  kind: text("kind", { enum: ["logo"] }).primaryKey(),   // un solo logo attivo
  mime: text("mime").notNull(),                           // image/png | image/jpeg
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  sha256: text("sha256").notNull(),                       // hex, usato come versione nell'URL
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  originalName: text("originalName").notNull(),           // max 200 caratteri, solo per la UI
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
  updatedById: text("updatedById"),                        // vedi NOTE su colonne utente in schema.ts
});
```

Migrazione con `npm run db:generate` (cartella `drizzle/<timestamp>_brand_logo/`).

## Modulo server `src/server/brand-logo.ts`

- `getBrandLogo(db): BrandLogo | null`: riga + `dataUrl` (`data:<mime>;base64,...`). Cache in memoria
  per processo indicizzata da `sha256` (leggere prima solo `sha256` con una select leggera; se uguale
  alla cache restituire quella). Basta così: la cache si invalida da sola quando cambia l'hash.
- `saveBrandLogo(db, { bytes, originalName, byUserId }, deps)`: valida (sopra), upsert su `kind="logo"`.
  Errori come `UserError` con testi italiani.
- `removeBrandLogo(db)`.
- `logoUrl(baseUrl, logo)`: `${baseUrl}/brand/logo/${sha256.slice(0, 16)}` (l'hash nell'URL rende la
  risorsa immutabile).

## Route

- `POST /api/settings/logo` (multipart, campo `file`): `requireAdmin`, `readLimitedFormData(req, 1.1 MB)`
  (`src/server/body-limit.ts`), `saveBrandLogo`, `revalidatePath("/impostazioni", "layout")`. Risposta
  JSON `{ ok, logo: { width, height, originalName, updatedAt, url } }` o `{ error }` 400.
- `DELETE /api/settings/logo`: `requireAdmin`, `removeBrandLogo`.
- `GET /brand/logo/[hash]` (pubblica, **aggiungere `/brand/` a `PREFIXES` in `src/lib/public-paths.ts`**):
  se `hash` corrisponde ai primi 16 caratteri dello `sha256` attuale → bytes con `Content-Type` dal DB,
  `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`; altrimenti
  404. Nessun redirect all'ultimo logo (un URL vecchio resta vecchio).

## Uso del logo

### PDF
- Componente `src/pdf/letterhead.tsx`: `<Letterhead company logo />` = logo a sinistra (altezza max
  40 pt, larghezza max 180 pt, proporzioni rispettate calcolandole da width/height), dati azienda a
  destra (ragione sociale, indirizzo, P.IVA, email, telefono, sito) in corpo 8. Senza logo: nome
  azienda in grassetto 14 pt al posto dell'immagine.
- `receipt.tsx` usa `Letterhead` al posto dell'attuale intestazione testuale (stessa informazione, più
  il logo). `loadProjectSheetData` e `conditions-preview` passano `logo: getBrandLogo(db)?.dataUrl`.

### Email
- **Immagine inline CID**, non remota (rispetta la scelta «no remote images»: Outlook e molti client
  bloccano le immagini remote; con il CID il logo si vede subito e non diventa un pixel di
  tracciamento).
- `Brand` (`src/server/email/brand.ts`) guadagna `logo?: { cid: "logo@crm"; mime; bytes; width; height }`;
  `brandFromSettings` resta pura, nuovo `brandWithLogo(db, settings)` che lo aggiunge.
- `renderEmail` (`layout.ts`): con logo, la fascia colorata diventa un header bianco con
  `<img src="cid:logo@crm" alt="${name}" height="40" width="<calcolato>" style="display:block;border:0">`
  seguito da una riga sottile del colore brand; senza logo resta la fascia attuale. Il testo
  alternativo non cambia.
- `composeEmail`/`send.ts`: se `brand.logo` c'è, aggiungere l'allegato nodemailer
  `{ filename: "logo.png|jpg", content: bytes, cid: "logo@crm", contentDisposition: "inline" }`.
  **Attenzione:** oggi `src/server/mailer.ts:91` copia negli allegati SMTP solo `filename` e `content`
  (il `cid` andrebbe perso): estendere il tipo `Attachment` con `cid?`, `contentType?`,
  `contentDisposition?` e passarli a nodemailer; l'outbox (`mailer.ts:33`) registra anche `cid` così i
  test lo possono verificare.
- Tutti i chiamanti che oggi passano `brandFromSettings(...)` per email: passare `brandWithLogo`.
- L'anteprima email nel catalogo (`src/server/email/catalog.ts`, pagina impostazioni messaggi) deve
  mostrare il logo: lì usare l'URL pubblico `/brand/logo/<hash>` al posto del `cid:` (opzione
  `logoSrc: "cid" | url` di `renderEmail`).

### Pagine pubbliche
- `PublicHeader` riceve `logoUrl?: string`; con logo mostra `<img src={logoUrl} alt={company.name}
  className="h-8 w-auto max-w-[180px] object-contain">` al posto di icona + nome (il nome resta
  come `alt` e nel `<title>`). Senza logo: come oggi. Aggiornare `loadPublicJob` e le pagine
  `/s`, `/firma`, `/t` per passarlo.

## UI: Impostazioni → Logo

- `src/app/(app)/impostazioni/logo/page.tsx` (solo admin, come le altre sezioni) + componente client
  `src/components/settings/logo-form.tsx`; voce «Logo» in `SECTIONS` (icona lucide `Image`), dopo
  «Azienda».
- Contenuto: anteprima del logo attuale su fondo bianco e su un riquadro che simula l'header email e
  l'intestazione PDF (proporzioni reali), nome file, dimensioni in px, data di aggiornamento.
  Pulsanti: «Carica nuovo logo» (input file `accept="image/png,image/jpeg"`, drag & drop facoltativo),
  «Rimuovi logo» (con conferma: «I documenti torneranno a mostrare il nome in testo»),
  «Anteprima PDF» (apre `/impostazioni/condizioni/anteprima`, che ora ha la carta intestata).
- Testo d'aiuto: «Usa un PNG con sfondo trasparente, largo almeno 600 px. Compare su preventivi,
  schede progetto, email e pagine per i clienti. Favicon e icone dell'app non cambiano.»
- Errori di validazione mostrati inline; toast di conferma dopo il salvataggio; `router.refresh()`.

## Test (A)

- Unit: `image-header.test.ts` (PNG, JPEG baseline/progressive, PNG interlacciato, JPEG CMYK, SVG,
  troncati, dimensioni fuori limite); `brand-logo.test.ts` (save/replace/remove, cache per hash);
  `email-layout.test.ts` (con e senza logo, `cid:` e allegato inline); `pdf.test.ts` (render scheda
  con logo PNG e JPEG non lancia); route `/brand/logo/[hash]` (hash giusto 200 + header, sbagliato 404);
  `public-paths` (`/brand/logo/x` pubblico).
- E2E: `settings.spec.ts` carica un PNG di fixture, vede l'anteprima, lo rimuove.
- Fixture: piccoli PNG/JPEG generati nel test (buffer costruiti a mano o file in `tests/fixtures/`).

---

# Parte B — Link del preventivo, PDF su carta intestata, tracciamento apertura

## Obiettivo

1. Ogni preventivo inviato ha un **link dedicato** `https://crm.inkarma.it/preventivo-<token>` che
   mostra il preventivo **su carta intestata** (logo, dati azienda, cliente, numero, data, descrizione,
   importo) con i pulsanti Approva/Rifiuta e «Scarica PDF».
2. Il preventivo si può mandare **come link, come PDF allegato o entrambi**. Il PDF contiene a sua volta
   il link («Visualizza e rispondi online»).
3. Lo staff vede **se e quando il cliente ha aperto il link**: prima apertura, ultima, numero di
   aperture, download del PDF, dispositivo. Alla prima apertura gli assegnatari ricevono una notifica.

**Limite dichiarato in UI:** l'apertura di un PDF allegato non è tracciabile (né deve esserlo: niente
pixel o JavaScript nei PDF). Si traccia solo il link. Quando il cliente apre il link scritto nel PDF,
quella visita conta.

## Perché un token dedicato e non `/s/<publicToken>`

`publicToken` è permanente e identifica tutto il progetto. Il preventivo ha versioni: il link deve
puntare a **una versione precisa** con il suo contenuto fotografato, così la v1 resta leggibile dopo la
v2 e si sa quale versione il cliente ha aperto. `/s/` resta la pagina di stato del progetto, con un
rimando al preventivo.

## Dati

```ts
// src/db/schema.ts
export const quoteLink = sqliteTable("quote_link", {
  id: text("id").primaryKey(),                       // uuid
  jobId: text("jobId").notNull().references(() => job.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),             // = job.quoteVersion al momento dell'invio
  token: text("token").notNull().unique(),           // 26 caratteri [a-z0-9], vedi sotto
  // fotografia del preventivo inviato (job.* viene sovrascritto dalle revisioni)
  amountCents: integer("amountCents").notNull(),
  description: text("description").notNull(),
  sentAt: integer("sentAt", { mode: "timestamp_ms" }).notNull(),
  sentById: text("sentById"),
  pdfAttached: integer("pdfAttached", { mode: "boolean" }).notNull().default(false),
  // aggregati del tracciamento (solo aperture «vere», vedi sotto)
  firstOpenedAt: integer("firstOpenedAt", { mode: "timestamp_ms" }),
  lastOpenedAt: integer("lastOpenedAt", { mode: "timestamp_ms" }),
  openCount: integer("openCount").notNull().default(0),
  pdfDownloadCount: integer("pdfDownloadCount").notNull().default(0),
}, (t) => [uniqueIndex("quote_link_job_version").on(t.jobId, t.version)]);

export const quoteView = sqliteTable("quote_view", {
  id: text("id").primaryKey(),
  quoteLinkId: text("quoteLinkId").notNull().references(() => quoteLink.id, { onDelete: "cascade" }),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
  kind: text("kind", { enum: ["fetch", "open", "pdf"] }).notNull(),
  source: text("source", { enum: ["preventivo", "progetto"] }).notNull(), // /preventivo-… o /s/…
  bot: integer("bot", { mode: "boolean" }).notNull().default(false),
  ip: text("ip"),                // come signature/quoteResponse (clientIp)
  userAgent: text("userAgent"),  // max 300 caratteri
}, (t) => [index("quote_view_link_at").on(t.quoteLinkId, t.at)]);
```

Migrazione `drizzle/<timestamp>_preventivo_link/`. **Backfill** nella stessa migrazione SQL: per ogni
`job` con `quoteVersion > 0` e `quoteAmountCents` non nullo, una riga `quote_link` per la versione
corrente con `sentAt = quoteSentAt`, token generato in SQL
(`lower(hex(randomblob(13)))` = 26 caratteri esadecimali, accettati da `isQuoteToken`), così anche i
preventivi già inviati hanno link e tracciamento da ora in avanti.

### Token
- `newQuoteToken()`: 16 byte da `crypto.randomBytes`, codificati in base32 minuscolo senza padding
  (alfabeto `abcdefghijklmnopqrstuvwxyz234567`), primi 26 caratteri (≥ 128 bit). Esempio:
  `preventivo-k3q9x2m7vdt4hw6ajcp5rzn8bf`.
- `isQuoteToken(s)`: `/^[a-z0-9]{20,40}$/`; token non validi → 404 senza query.

## URL e instradamento

- Pagina App Router in `src/app/preventivo/[token]/page.tsx`. Un segmento dinamico non può avere un
  prefisso (`preventivo-[token]` non è supportato), quindi in `next.config.ts`:
  `rewrites: async () => [{ source: "/preventivo-:token", destination: "/preventivo/:token" },
  { source: "/preventivo-:token/pdf", destination: "/preventivo/:token/pdf" }]`. Se `rewrites` esiste
  già, aggiungere le regole a quelle presenti.
- Il proxy (`src/proxy.ts`) vede il path **originale**: aggiungere sia `/preventivo-` sia `/preventivo/`
  a `PREFIXES` e a `CAPPED_PUBLIC_POST` in `src/lib/public-paths.ts`, più `/api/preventivo/` a
  `PREFIXES` (beacon). Test in `public-paths.test.ts`.
- Link canonico generato ovunque: `quoteUrl(baseUrl, token) = ${baseUrl}/preventivo-${token}`.
- Metadata della pagina: `robots: noindex,nofollow`, `referrer: no-referrer` (come `/s/`), titolo
  `Preventivo <code> · <azienda>`. **Niente Open Graph con importo o descrizione** (le anteprime di
  WhatsApp/Telegram non devono esporre il contenuto): solo titolo generico «Preventivo · <azienda>».

## Server `src/server/quote-link.ts`

- `createQuoteLink(tx, { jobId, version, amountCents, description, sentAt, sentById, pdfAttached })`:
  chiamata **dentro la transazione di `sendQuote`** (`inTransaction`), così link e versione nascono
  insieme. Restituisce il token.
- `loadPublicQuote(db, token)`: link + job + cliente + `company` + logo + `current` (link della
  versione più recente dello stesso job, se diversa) + stato della risposta (`quoteAwaitingAnswer`
  applicato **solo** se `link.version === job.quoteVersion`). Niente note, brief o nomi operatori
  (stessa regola di `/s/`).
- `recordQuoteFetch(db, link, req, deps)`: scrive `quote_view{kind:"fetch"}` a ogni GET server della
  pagina, con `bot = isLikelyBot(userAgent)`. Non tocca gli aggregati.
- `recordQuoteOpen(db, token, req, { kind: "open" | "pdf", source }, deps)`:
  1. ignora (nessuna scrittura) se la richiesta ha una **sessione staff valida** (`getSessionUser()`):
     l'operatore che controlla il link non deve falsare il dato; la UI staff dice «Anteprima: le tue
     visite non vengono contate»;
  2. ignora se `isLikelyBot(userAgent)`;
  3. **dedup**: se esiste un `quote_view` dello stesso link, stesso `kind`, stesso ip+userAgent negli
     ultimi 30 minuti, aggiorna solo `lastOpenedAt`;
  4. altrimenti insert `quote_view` + aggiornamento atomico degli aggregati
     (`openCount + 1` o `pdfDownloadCount + 1`, `lastOpenedAt = now`,
     `firstOpenedAt = coalesce(firstOpenedAt, now)`);
  5. se questa è la **prima apertura** (firstOpenedAt era null, e anche un download PDF conta come
     prima apertura) → `fireNotify` agli assegnatari: titolo `Preventivo aperto · <code>`, corpo
     `v<version> · <importo> · <dispositivo>`, url `projectHref(jobId)`. Una sola notifica per versione.
- `isLikelyBot(ua)` in `src/domain/bots.ts` (puro, testato): UA vuoto o che contiene, senza distinzione
  di maiuscole, `bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|
  skypeuripreview|microsoft office|outlook-ios-linkpreview|bingpreview|google-safety|googleimageproxy|
  headless|python-requests|curl|wget|go-http-client|okhttp|java/|libwww|proofpoint|mimecast|barracuda`.
- `describeDevice(ua)`: etichetta breve italiana per la UI e la notifica («iPhone · Safari»,
  «Android · Chrome», «Windows · Edge», «Mac · Safari», altrimenti «Browser»). Pura, testata.

## Cos'è un'«apertura» (anti falsi positivi)

Scanner antiphishing (Outlook Safe Links, Gmail, Proofpoint) e anteprime dei link (WhatsApp, Telegram)
scaricano la pagina **senza che il cliente l'abbia aperta**. Regola:

- **GET server della pagina** → solo `fetch` (log grezzo, mai notifica, mai «aperto»).
- **Apertura vera** = beacon JavaScript dal browser: il componente client
  `src/components/public/quote-open-beacon.tsx` dopo l'idratazione, quando
  `document.visibilityState === "visible"` da almeno **1,5 s** (se la pagina nasce nascosta, aspetta
  `visibilitychange`), fa una sola `fetch("/api/preventivo/<token>/open", { method: "POST",
  keepalive: true, body: JSON.stringify({ source }) })`. Una volta per scheda: chiave in
  `sessionStorage` (`quote-open:<token>`), letta/scritta in try/catch.
- **Download PDF** dalla pagina pubblica (`GET /preventivo/<token>/pdf`) → `kind: "pdf"`, stesse
  esclusioni (staff, bot, dedup), conta come apertura. `HEAD` non conta.
- **Pagina `/s/<publicToken>`**: se il progetto è in `proposta_inviata`, anche lì il beacon registra
  un'apertura sul link della **versione corrente** con `source: "progetto"` (il cliente legge la
  proposta anche da lì: l'apertura va contata comunque). Endpoint:
  `POST /api/preventivo/by-project/<publicToken>/open` o, più semplice, lo stesso endpoint con il token
  del link della versione corrente passato dalla pagina `/s/` al componente.

Endpoint `src/app/api/preventivo/[token]/open/route.ts`: solo POST, body ≤ 1 KB (già coperto dal
proxy se aggiunto a `CAPPED_PUBLIC_POST`; altrimenti controllare `content-length`), risposta sempre
`204` (anche per token sconosciuto: non rivela niente), `Cache-Control: no-store`. Limite di frequenza
in memoria: max 30 richieste/minuto per token+ip, oltre → 204 senza scrivere.

## Pagina pubblica `/preventivo-<token>`

Server component, `load = cache(loadPublicQuote)`, `recordQuoteFetch` (in `after()` di `next/server`
per non rallentare il render, se disponibile; altrimenti sincrono, è una insert).

Layout «carta intestata» (larghezza come `/s/`, `max-w-2xl`, carta bianca con ombra su sfondo
`muted`; su mobile senza margini):
1. `PublicHeader` con logo.
2. Blocco intestazione: logo grande + dati azienda (come il PDF), a destra «Preventivo n.
   `<code>-v<version>`» e «Data: <sentAt>».
3. «Spett.le <cliente>» con indirizzo e P.IVA se presenti.
4. Oggetto: titolo del progetto.
5. Descrizione (testo con a capo preservati, `whitespace-pre-line`).
6. Totale grande: `formatEuro(amountCents)` + nota importo dalle impostazioni (vedi sotto).
7. Se la versione è la corrente e attende risposta: `QuotePanel` esistente (stessa action
   `respondToQuoteAction`, vedi sotto). Se ha già una risposta: esito con data. Se **superata** da una
   versione più recente: banner «Questa versione è stata sostituita» + pulsante «Vedi il preventivo
   aggiornato» (link alla versione corrente), niente form.
8. Pulsanti: «Scarica PDF» (`/preventivo-<token>/pdf`), «Segui il progetto» (`/s/<publicToken>`).
9. `PublicContacts` + `PublicFooter` come `/s/`.
10. `<QuoteOpenBeacon token source="preventivo" />`.

Token sconosciuto → `not-found.tsx` (copiare lo stile di `src/app/s/[token]/not-found.tsx`).

### Risposta dal link del preventivo
`respondToQuote` oggi cerca per `job.publicToken`. Estrarre il corpo in
`respondToQuoteForJob(db, jobId, input, deps)` e lasciare due ingressi: `respondToQuote` (token di
progetto, invariato) e `respondToQuoteByLink(db, { quoteToken, ... })` che risolve
`quote_link → jobId` e passa `version = link.version` (il client non può scegliere un'altra versione).
Nuova server action `src/app/preventivo/[token]/actions.ts` con lo stesso `RespondState`; `QuotePanel`
riceve l'action come prop (o un `mode`) per funzionare su entrambe le pagine. Nessun cambiamento al
comportamento di `/s/`.

## PDF del preventivo su carta intestata

`src/pdf/quote.tsx` (`renderQuotePdf(data): Promise<Buffer>`), A4, font Inter:
- `Letterhead` (parte A) in alto;
- titolo «PREVENTIVO» + n. `<code>-v<version>` + data invio + (se impostata) «Valido fino al <data>»;
- destinatario (cliente: nome/ragione sociale, indirizzo, P.IVA/CF se presenti);
- oggetto (titolo progetto), descrizione, totale con nota importo;
- riquadro «Visualizza e rispondi online» con l'URL completo del link (`<Link src>` cliccabile);
- condizioni generali: se `settings` ha condizioni (le stesse della scheda progetto), appenderle su
  pagina nuova riusando il componente delle condizioni di `receipt.tsx` (estrarlo in
  `src/pdf/conditions.tsx` se non è già separabile);
- piè di pagina su ogni pagina: dati legali azienda + «Pagina x di y».
Dati: `loadQuotePdfData(db, linkId, baseUrl)` in `src/server/quote-link.ts` (fotografia dal
`quote_link`, cliente e azienda attuali, logo).

Route:
- staff: `GET /api/jobs/[id]/quote/pdf?version=<n>` (sessione richiesta, default versione corrente,
  `inline`, `no-store`, via `pdfResponse`). Non conta come apertura.
- pubblica: `src/app/preventivo/[token]/pdf/route.ts` → `recordQuoteOpen(kind:"pdf")` poi il PDF,
  `Content-Disposition: inline; filename="Preventivo-<code>-v<version>.pdf"`, `no-store`,
  `X-Robots-Tag: noindex`.

## Invio (operatore)

Dialog «Invia preventivo» in `src/components/job/quote-card.tsx`:
- nuovo campo **«Come lo invii»** (ToggleGroup): «Link + PDF allegato» (predefinito, da impostazioni),
  «Solo link». Sotto: testo «L'apertura del link viene registrata; quella del PDF allegato no.»
- `sendQuoteAction` / `SendQuoteInput` guadagnano `attachPdf: boolean`.
- `sendQuote`: dentro la transazione crea il `quote_link`; dopo il commit l'email `quoteTemplate`
  usa **`{{link}}` = link del preventivo** (non più `/s/`) e, se `attachPdf`, allega
  `Preventivo-<code>-v<version>.pdf`. Il pulsante call-to-action dell'email del preventivo dice
  «Apri il preventivo». Nuovo segnaposto `{{link_progetto}}` (pagina `/s/`) disponibile nei modelli;
  aggiornare `catalog.ts` (esempi), il testo d'aiuto dei segnaposto e `default-templates.ts`
  (`proposta_inviata` resta coerente: «Può leggerla e approvarla qui: {{link}}»).
  Serve un modo per passare a `changeStatus` link e allegati specifici dell'invio: aggiungere a
  `ChangeStatusInput` un `emailLink?: string` e `emailAttachments?: MailAttachment[]` (o un callback
  `afterCommit`) senza cambiare il comportamento degli altri stati.
- Nessun invio automatico nuovo: tutto parte dal pulsante esistente.

Strumenti in card per l'invio manuale (WhatsApp, email personale): pulsanti **«Copia link»**
(clipboard + toast) e **«Scarica PDF»** (route staff) per la versione corrente.

## Cosa vede lo staff

`JobQuote` (`src/server/job-page.ts`) guadagna `link: { url, version, firstOpenedAt, lastOpenedAt,
openCount, pdfDownloadCount, pdfAttached, views: { at, kind, source, device, bot }[] (ultime 20, bot
esclusi di default) } | null`.

`quote-card.tsx`, sotto «Inviato il …»:
- **Non ancora aperto** (pallino grigio): «Non ancora aperto» + «inviato N giorni fa».
- **Aperto** (pallino verde): «Aperto il 08/12 alle 14:32 · iPhone · Safari» e, se più di una,
  «Aperto 3 volte, l'ultima ieri alle 09:10 · PDF scaricato 1 volta».
- Link «Dettagli» → popover/elenco delle visite (data, cosa: «Pagina preventivo», «Pagina progetto»,
  «PDF scaricato», dispositivo). Un interruttore «Mostra anche anteprime automatiche» rivela i `fetch`
  e i bot, con la spiegazione «Scanner antispam e anteprime di WhatsApp/Telegram: non sono il cliente».
- Per versioni precedenti: stesso riepilogo compatto («v1: aperto 2 volte»).

`timeline.tsx` (`src/server/job-page.ts` costruisce gli elementi): nuova voce sintetica «Il cliente ha
aperto il preventivo v<n>» alla `firstOpenedAt` di ogni link (stesso approccio di `whatsappClickedAt`;
**non** una `note`, perché `note.authorId` è obbligatorio).

Elenco progetti (`src/components/job/jobs-table.tsx`): per i progetti in `proposta_inviata`, accanto
allo stato un'icona occhio (aperto, con tooltip della data) o occhio barrato (non aperto). Dato da
`src/server/job-list.ts` con una join sull'ultimo `quote_link`.

## Impostazioni del preventivo

Nuova chiave `quote` in `DEFAULT_SETTINGS` + validazione (schema come le altre sezioni) e nuova sezione
**Impostazioni → Preventivi** (`/impostazioni/preventivi`, icona `ReceiptText`, voce in `SECTIONS` dopo
«Logo»); il modello email `quoteTemplate` resta in «Messaggi». Campi:
- `amountNote` (testo, max 120, default «Importi IVA esclusa»), stampato sotto il totale;
- `validityDays` (intero 0–365, default 30; 0 = nessuna scadenza stampata);
- `attachPdfByDefault` (boolean, default true).

La scadenza è **solo stampata**: il link non scade e la risposta resta possibile (scadenza reale = fuori
ambito, da decidere col titolare).

## Privacy e conservazione

- IP e user agent delle visite sono dati personali: stessa base (interesse legittimo a sapere se la
  proposta è stata ricevuta) e stesso trattamento già in uso per risposta al preventivo e firma.
  **Da fare dal titolare:** citare nell'informativa privacy che le aperture del link del preventivo
  vengono registrate (data, IP, dispositivo).
- Conservazione: le righe `quote_view` più vecchie di **12 mesi** si cancellano (gli aggregati su
  `quote_link` restano). Agganciare la pulizia al job periodico esistente (vedere
  `src/server/event-cleanup.ts` / `monitor-worker.ts` e seguire lo stesso schema); costante
  `QUOTE_VIEW_RETENTION_DAYS = 365`.
- Nessun pixel nelle email, nessun tracciamento dentro il PDF.

## Test (B)

Unit (vitest, `tests/unit/`):
- `quote-token.test.ts`: formato, unicità statistica, `isQuoteToken`.
- `bots.test.ts`: UA reali (WhatsApp, facebookexternalhit, TelegramBot, Slackbot, Outlook Safe Links,
  GoogleImageProxy, curl) → bot; iPhone Safari, Android Chrome, Windows Edge → non bot;
  `describeDevice`.
- `quote-link.test.ts`: `sendQuote` crea il link nella stessa transazione (se l'invio fallisce non
  resta il link); la v2 crea un secondo link e la v1 resta leggibile con «sostituita»;
  `recordQuoteOpen`: bot ignorato, staff ignorato, dedup 30 min, aggregati, `firstOpenedAt` invariato
  alla seconda apertura, **notifica solo alla prima**, PDF conta come apertura; `recordQuoteFetch` non
  tocca gli aggregati; `respondToQuoteByLink` usa la versione del link e rifiuta una versione superata
  (`stale`); backfill della migrazione.
- `pdf.test.ts`: `renderQuotePdf` con e senza logo, con e senza condizioni, descrizione lunga (più
  pagine).
- `public-paths.test.ts`: `/preventivo-abc…`, `/preventivo/abc…`, `/api/preventivo/…` pubblici;
  POST cappati.
- Email: l'invio del preventivo usa il link `/preventivo-…` in `{{link}}`, allega il PDF solo con
  `attachPdf`, `{{link_progetto}}` funziona.
- Pulizia: righe oltre 365 giorni cancellate, aggregati intatti.

E2E (Playwright, `tests/e2e/quote-link.spec.ts`): l'operatore invia un preventivo → nell'outbox l'email
contiene `/preventivo-` e l'allegato PDF → contesto browser **senza sessione** apre il link →
dopo il beacon la card del progetto (contesto operatore) mostra «Aperto» → il cliente approva dal
link → stato «approvato». Aprire il link con la sessione operatore **non** cambia «Non ancora aperto».

## Ordine di lavoro consigliato

1. A: `image-header` + tabella + `brand-logo.ts` + route + impostazioni UI + test.
2. A: `Letterhead` in PDF, logo nelle email (CID), `PublicHeader`. Test.
3. B: tabelle + migrazione con backfill + `quote-link.ts` + `bots.ts` + test.
4. B: rewrite/proxy, pagina `/preventivo-…`, beacon + endpoint, action di risposta. Test.
5. B: `quote.tsx` PDF + route staff/pubblica.
6. B: dialog di invio, email con link/allegato, card/timeline/elenco, impostazioni «Preventivi».
7. Pulizia retention, CHANGELOG, voce in `src/domain/news.ts`, `docs/deploy.md` se serve.

Comandi: Node 22 (`export PATH=$HOME/.local/node22/bin:$PATH`), `npm run lint`, `npx tsc --noEmit`,
`npm test`, `npm run db:generate`; e2e con `LD_LIBRARY_PATH=$HOME/.local/pw-libs` (solo progetto desktop).

## Decisioni prese (2026-12-08, delegate dal titolare: «nel modo migliore per noi»)

Sostituiscono le decisioni aperte della prima versione. Dove contraddicono il testo sopra, vale questa sezione.

### D1. Importi: netti, con scorporo IVA esplicito
Tutto il CRM ragiona IVA esclusa («+ IVA» su rinnovi, servizi, documenti, scheda progetto): l'importo
del preventivo resta **imponibile**. Per evitare equivoci («pensavo fosse IVA inclusa») e perché ai
**privati** il prezzo va indicato comprensivo di imposte (Codice del Consumo), il preventivo mostra
sempre lo scorporo:

- nuova impostazione `quote.vatRate` (intero 0–30, default **22**; 0 = niente righe IVA, si stampa solo
  la nota). `amountNote` resta come testo libero facoltativo, **default vuoto** (lo scorporo lo rende
  superfluo); `amountNote` vuota → non si stampa nulla.
- funzione pura `quoteTotals(netCents, vatRate) → { net, vat, gross }` in `src/domain/quote-totals.ts`,
  IVA = `Math.round(net * vatRate / 100)`; test unitari (arrotondamenti, 0%).
- **PDF, pagina `/preventivo-…` e pannello preventivo di `/s/`**: righe «Imponibile», «IVA 22%»,
  «Totale». Cifra in evidenza: cliente `azienda` → imponibile con «+ IVA»; cliente `privato` → totale
  IVA inclusa (dicitura «IVA inclusa»). Le altre righe sempre visibili sotto.
- `{{importo}}` nell'email del preventivo e negli stati collegati: `azienda` → «1.000,00 € + IVA»,
  `privato` → «1.220,00 € IVA inclusa» (con `vatRate` 0: solo l'importo). Una funzione unica
  `formatQuoteAmount(netCents, customerKind, vatRate)` usata ovunque si formatta l'importo del
  preventivo per il cliente.
- Dialog «Invia preventivo»: etichetta «Importo (IVA esclusa)» e anteprima live «Totale IVA inclusa: …».
- La card staff mostra l'imponibile come oggi più «(… IVA inclusa)» in piccolo.
- L'impostazione «Preventivi» espone `vatRate` («Aliquota IVA %, 0 se non applichi l'IVA»).

### D2. Validità 30 giorni: informativa, mai bloccante per il cliente
- Resta `validityDays = 30`, stampato «Offerta valida fino al <data>» (sentAt + giorni, Europe/Rome,
  fine giornata).
- Dopo la scadenza il cliente **può ancora approvare** (un sì non si perde), ma la pagina mostra sopra
  il form: «La validità di questa offerta è terminata il <data>. Può comunque approvarla: le
  confermeremo noi condizioni e tempi.»
- Una risposta arrivata dopo la scadenza salva `quoteResponse.afterExpiry = true`; la notifica allo
  staff dice «Preventivo approvato dopo la scadenza · <code>» e la card mostra un avviso «Approvato
  dopo la scadenza del <data>: verifica prezzi e tempi prima di partire».
- Card staff: con preventivo in attesa e scaduto, badge «Scaduto il <data>».

### D3. Notifica di prima apertura: solo push
L'apertura è un segnale utile ma non urgente quanto una risposta: **solo notifica push** agli
assegnatari (rispettando `user.notifyPush`), niente email. `NotifyPayload` guadagna
`channels?: { push?: boolean; email?: boolean }` (default entrambi, comportamento attuale invariato);
la prima apertura usa `{ email: false }`. La risposta al preventivo resta push + email.

### D4. Promemoria nella lista «Da fare» (incluso)
Per i miei progetti in `proposta_inviata` con preventivo della versione corrente senza risposta,
`TodoJob` guadagna `quoteHint?: { tone: "warn" | "info"; text: string }` (uno solo, in quest'ordine di
priorità):
1. scaduto: «Preventivo scaduto il <data> senza risposta» (warn);
2. non aperto da ≥ 2 giorni: «Preventivo non ancora aperto · inviato <n> giorni fa» (warn);
3. aperto da ≥ 3 giorni senza risposta: «Aperto <n> giorni fa, nessuna risposta: un richiamo?» (info).
Costanti `QUOTE_NOT_OPENED_DAYS = 2`, `QUOTE_NO_ANSWER_DAYS = 3` in `src/domain/quote-follow-up.ts`
(funzione pura `quoteFollowUp(link, now, validityDays)`, testata). `todo-list.tsx` lo mostra come riga
piccola sotto il titolo del progetto (ambra per warn, muted per info). Nessuna email automatica al
cliente: decide sempre una persona.

### D5. Privacy: trasparenza sulla pagina + testo per l'informativa
- Nuovo campo `company.privacyUrl` (https o vuoto), default `https://www.inkarma.it/privacy.html`,
  modificabile in Impostazioni → Azienda (`COMPANY_LABELS`: «Informativa privacy (link)»).
- Sulla pagina `/preventivo-…` (e su `/s/` quando il beacon è attivo), nel piè di pagina, in piccolo:
  «Per sapere che la proposta Le è arrivata registriamo quando apre questa pagina (data, indirizzo IP,
  tipo di dispositivo), per 12 mesi.» + link «Informativa privacy» se `privacyUrl` è impostato.
- Testo da aggiungere all'informativa del sito: [informativa-preventivi.md](informativa-preventivi.md).
- Nessun cookie, nessun tracciamento nel PDF o nelle email (invariato).
