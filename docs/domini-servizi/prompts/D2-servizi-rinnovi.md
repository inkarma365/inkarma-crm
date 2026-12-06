# Modulo D2 — Servizi ricorrenti, costi e pagina Rinnovi (modello: claude-sonnet-5-5, effort medium)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §4 (righe D2) e §5.D2; file: DESIGN §6 riga D2.

## Obiettivo
Per ogni cliente si segnano i servizi che paga in modo ricorrente (hosting, caselle email, spazio aggiuntivo, SSL,
backup, manutenzione, SEO, marketing, licenze…): prezzo, periodicità, prossimo rinnovo, fornitore, costo nostro. La
scheda cliente mostra il totale annuo; la pagina «Rinnovi» mostra cosa scade e quanto si incassa.
Codice da leggere: `src/domain/billing-period.ts`, `src/server/renewals.ts` (`listRenewals`: usalo, non duplicarlo),
`src/db/schema.ts` (`service`, `renewalLog`, `renewalReminder` in sola lettura), `src/app/(app)/clienti/**`,
`src/components/customer/customer-edit-dialog.tsx`, `src/domain/money.ts`, `src/lib/format.ts`, `src/components/ui/**`.

## Server — `src/server/services.ts`
- `serviceInput` zod: `kind` (SERVICE_KINDS), `description` (1–200), `domainId` (facoltativo, deve appartenere allo
  stesso cliente), `provider` (max 100), `priceCents` (≥ 0), `costCents` (facoltativo ≥ 0), `period` (BILLING_PERIODS),
  `startedAt` (giorno facoltativo), `nextRenewalAt` (giorno obbligatorio), `autoRenew`, `reminderEnabled`, `notes`.
- `createService`, `updateService`, `deleteService` (conferma lato UI), `cancelService(db, id, now)` / `reactivateService`,
  `markServiceRenewed(db, id, byUserId, now)` → sposta `nextRenewalAt` con `nextRenewalKey(next, period, startedAt)`, scrive
  `renewal_log` (`itemKind "servizio"`, from/to, `amountCents = priceCents`), in transazione; rifiuta servizi cessati.
- `customerServicesSummary(db, customerId, todayKey)` → servizi (attivi e cessati), domini gestiti (da `listRenewals`
  o da `domainName`), `annualTotalCents` (servizi attivi con `annualCents` + `renewalPriceCents` dei domini gestiti),
  `annualCostCents` e margine (solo se almeno un costo è noto), prossimo rinnovo.
- `renewalsOverview(db, { days, todayKey })` per `/rinnovi`: voci scadute (ultimi 90 giorni, servizi con
  `nextRenewalAt` < oggi e domini con scadenza passata) e voci da oggi a oggi + days, raggruppate per mese con subtotali,
  più KPI: ricavi ricorrenti annui totali (tutti i clienti), importo in scadenza nel periodo, numero voci senza email
  cliente. Per ogni voce lo stato dell'ultimo promemoria se esiste (lettura di `renewal_reminder` per cliente e
  `dueDate`, cercando la voce negli `items`).

## Interfaccia
- `src/components/customer/services-card.tsx` (`CustomerServicesCard`): riquadro «Servizi e costi» con totale annuo in
  evidenza («1.240,00 € l'anno + IVA», margine se noto), tabella (desktop) / schede (mobile): tipo
  (`SERVICE_KIND_LABELS`), descrizione e dominio, periodicità (`PERIOD_LABELS`), prezzo per periodo e equivalente
  annuo, prossimo rinnovo con badge (scaduto rosso, ≤ 30 gg ambra), fornitore/costo in piccolo; righe dei domini gestiti
  (sola lettura, link a `/domini/[id]`); menu azioni: Modifica, «Rinnovato» (conferma: «Il prossimo rinnovo passa dal
  12/03/2027 al 12/03/2028»), Cessa/Riattiva, Elimina. «Aggiungi servizio» apre il form (dialog in
  `src/components/service/`): campi come sopra, importi in euro con `parseEuro`, prossimo rinnovo proposto =
  data inizio + un periodo (modificabile). «Mostra cessati» per i servizi cessati.
- `/rinnovi`: titolo, KPI, segmenti 30/60/90/365 giorni (`searchParams`), sezione «Scaduti» in evidenza, poi gruppi per
  mese («Gennaio 2027 · 4 voci · 820,00 €»); ogni riga: data, cliente (link), voce, periodicità, importo, icone/testo
  per «promemoria disattivato», «cliente senza email», «promemoria inviato il …»; «Rinnovato» sui servizi. Vuoto
  gentile se non c'è nulla.
- Server actions in `src/app/(app)/rinnovi/actions.ts` e/o `src/components/service/actions.ts` (file tuoi):
  `requireUser`, input non fidato validato, `revalidatePath` della scheda cliente e di `/rinnovi`.

## Test (vitest)
`tests/unit/services.test.ts` (validazione, dominio di un altro cliente rifiutato, rinnovo con fine mese ancorato e
renewal_log, cessazione esclusa dai totali e dai rinnovi, totale annuo con periodi misti e domini) e
`tests/unit/renewals.test.ts` (`listRenewals` e `renewalsOverview`: intervalli, scaduti, raggruppamento per mese,
dominio non gestito escluso, scadenza manuale).
