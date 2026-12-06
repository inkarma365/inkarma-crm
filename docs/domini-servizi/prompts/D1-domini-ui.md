# Modulo D1 — Domini: gestione e interfaccia (modello: claude-sonnet-5-5, effort medium)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §4 (righe D1) e §5.D1; file: DESIGN §6 riga D1
(più `src/components/shell/bottom-nav.tsx` solo se serve un ritocco: non dovrebbe).

## Obiettivo
Il team registra i domini di ogni cliente e vede a colpo d'occhio: sito online/errore/offline, scadenza, registrar,
nameserver e DNS. Codice da leggere prima: `src/app/(app)/clienti/**`, `src/components/customer/customer-edit-dialog.tsx`
(form in dialog con errori per campo), `src/server/customers.ts`, `src/components/job/jobs-table.tsx` (tabelle),
`src/app/(app)/impostazioni/**` (pagine e action), `src/components/ui/**`, `src/server/search.ts` e
`src/components/shell/search-command.tsx`, gli stub `src/server/domain-lookup/index.ts` (A) e `src/server/uptime.ts` (B):
chiamali con le firme dello stub, le implementazioni arrivano in parallelo.

## Server — `src/server/domains.ts`
- `domainInput` zod: `name` (normalizzato con `normalizeDomainName`, errore «Dominio non valido: scrivi ad esempio
  esempio.it»), `customerId` (esistente), `managedByUs`, `renewalPriceCents` (≥ 0, da `parseEuro` lato action),
  `reminderEnabled`, `expiresAtManual` (giorno `YYYY-MM-DD` o vuoto), `monitorEnabled`, `monitorUrl` (vuoto o URL
  http(s) valido, max 500), `notes` (max 2000). Duplicato → `UserError` «Il dominio esempio.it è già registrato per il
  cliente <nome>».
- `createDomain(db, input, byUserId, now)`, `updateDomain(db, id, input, now)` (può cambiare cliente), `deleteDomain(db, id)`
  (i `domain_check` vanno via a cascata, i servizi collegati perdono il collegamento), `getDomain`,
  `listDomains(db, { q?, filter?: "tutti" | "problemi" | "in_scadenza" | "non_gestiti", customerId? }, todayKey)` con
  cliente, scadenza effettiva (`effectiveExpiryKey`) e giorni mancanti; ordinamento: problemi prima, poi scadenza.
- `domainUptime(db, id, now)` → `{ pct24h, pct7d, pct30d, bars: { start: Date; status: SiteStatus | null }[] }`:
  48 barre da 30 minuti nelle ultime 24 h (stato peggiore del periodo; null = nessun dato), percentuali = controlli online
  / controlli totali (null se nessun controllo).

## Interfaccia
- `/domini` (server component, `searchParams` è una Promise in Next 16): titolo, KPI in alto (totale domini, siti con
  problemi, in scadenza entro 30 giorni, scaduti), filtri come link/segmenti, ricerca per nome o cliente, tabella su
  desktop e schede su mobile: pallino stato sito (verde online, ambra errore, rosso offline, grigio non monitorato/non
  ancora controllato) con testo per accessibilità, dominio (forma Unicode con `displayDomainName`), cliente (link),
  scadenza con badge (rosso scaduto, ambra ≤ 30 gg, neutro), registrar, DNS (`dnsProvider`), ultimo controllo
  («3 min fa»). «Nuovo dominio» apre il form.
- Form dominio (dialog riutilizzabile in `src/components/domain/`): dominio, cliente (selettore con ricerca; nel
  riquadro del cliente è già scelto e nascosto), «Rinnovo gestito da noi», prezzo di rinnovo annuo (€), «Email di
  promemoria al cliente», scadenza manuale (con spiegazione: «Solo se il registro non la fornisce»), monitoraggio
  attivo, URL da controllare (segnaposto `https://<dominio>/`), note. Dopo il salvataggio di un nuovo dominio avvia
  senza attendere `refreshDomainWhois` e `checkDomainNow` (`void promise.catch(log)`), poi `revalidatePath`.
- `/domini/[id]`: intestazione (dominio, cliente, stato), riquadri «Registrazione» (registrar, registrato il, scade il,
  giorni mancanti, stati EPP tradotti in modo semplice per i più comuni: clientTransferProhibited → «Trasferimento
  bloccato», ecc., fonte e data dell'ultima lettura, `whoisError` in evidenza), «DNS» (nameserver, provider, A/AAAA, MX),
  «Sito» (stato, codice HTTP, errore, tempo di risposta, da quando, barra 24 h con `title`/aria per ogni barra, uptime
  24 h/7 gg/30 gg, certificato SSL con scadenza e badge se ≤ 14 giorni), «Rinnovo» (gestito, prezzo, promemoria),
  azioni «Aggiorna dati WHOIS» e «Controlla ora» (server actions che attendono il risultato, pulsante in caricamento,
  toast con esito; errore dei moduli A/B mostrato in italiano), «Modifica», «Elimina» (conferma con il nome del
  dominio digitato).
- `src/components/customer/domains-card.tsx` (`CustomerDomainsCard`): riquadro «Domini» nella scheda cliente con elenco
  compatto (stato, nome → `/domini/[id]`, scadenza badge) e «Aggiungi dominio» (cliente preimpostato). Se il cliente
  non ha domini mostra solo il titolo, una riga vuota gentile e il pulsante.
- Ricerca globale: aggiungi i domini ai risultati (gruppo «Domini», link a `/domini/[id]`), senza peggiorare le
  ricerche esistenti (leggi i loro test).

## Test (vitest)
`tests/unit/domains.test.ts`: validazione e normalizzazione, duplicato con messaggio, update che cambia cliente,
delete a cascata, `listDomains` (filtri, ordinamento, scadenza manuale vs registro), `domainUptime` (barre e percentuali
con controlli finti), ricerca per dominio.
