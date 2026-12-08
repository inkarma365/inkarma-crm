# Task 1: schema, migrazione e account di servizio

Stato: DONE.

## Cosa è stato fatto

- Migrazione `drizzle/20261208143756_api_esterna/` (generata con drizzle-kit, SQL controllato: solo `CREATE TABLE`, due `ALTER TABLE ADD` e indici).
- Colonna `user.is_service` (boolean, not null, default false) e relativa esclusione dai flussi umani.
- Sei tabelle nuove, tutte in `src/db/schema.ts` (in coda al file). Le colonne che puntano a un utente sono testo senza FK, come nel resto dello schema (gli utenti si disattivano, non si cancellano).
- Hook better-auth, servizio `src/server/api/service-accounts.ts`, impostazione `api.enabled`, `assertPerson`.

## Schema

- `api_key`: `id`, `name`, `note`, `keyId` (unique), `secretHash`, `pepperVersion` (default 1), `userId` (l'account di servizio), `scopes` (JSON string[]), `allowedCidrs` (JSON string[] | null), `quotas` (JSON `ApiQuotas`), `createdById`, `createdAt`, `expiresAt` (not null), `lastUsedAt`, `lastUsedIp`, `revokedAt`, `revokedById`, `expiryWarnedAt`. Indice su `userId`.
- `api_audit`: `id`, `apiKeyId`, `userId`, `requestId`, `method`, `operationId`, `resourceType`, `resourceId`, `status`, `errorCode`, `ip`, `userAgent`, `durationMs`, `at`. Indici `(apiKeyId, at)` e `(at)`.
- `api_audit_agg`: `bucketMinute`, `kind` (`auth_fail|rate_limited|forbidden`), `subject`, `count`. PK composta (`bucketMinute`, `kind`, `subject`). `subject` è `key:<apiKeyId>` oppure `ip:<indirizzo>`: una colonna sola invece di `apiKeyId` e `ip` nullabili, perché in SQLite i NULL non collidono in una PK/unique e l'upsert per minuto non funzionerebbe.
- `api_idempotency`: `apiKeyId`, `key`, `method`, `route`, `requestHash`, `state` (`pending|done|unknown`, default `pending`), `status`, `responseJson`, `createdAt`. Unique `(apiKeyId, key)` (indice `api_idempotency_key_uq`); indice su `createdAt` per la pulizia a 7 giorni. Nessuna PK propria: la riga si identifica con la coppia unique.
- `api_quota`: `apiKeyId`, `day` (YYYY-MM-DD Europe/Rome), `bucket` (`approvals|drafts|ai_tokens|upload_bytes|download_bytes|costly`), `count`. PK composta (`apiKeyId`, `day`, `bucket`).
- `api_action`: `id`, `apiKeyId`, `userId` (account di servizio proponente), `kind` (`quote.send|receipt.send|status.notify|share.create`), `status` (`pending|approved|done|failed|rejected|cancelled|expired`, default `pending`), `targetType`, `targetId`, `payload` (JSON), `recipients` (JSON string[]), `result` (JSON | null), `error`, `createdAt`, `decidedById`, `decidedAt`, `contactChangedWarning` (boolean, default false). Indici `(status, createdAt)` e `(apiKeyId)`.
- Costanti esportate da `schema.ts` per i task successivi: `API_QUOTA_BUCKETS`, `ApiQuotaBucket`, `ApiQuotas`, `API_ACTION_KINDS`, `API_ACTION_STATUSES`, `API_IDEMPOTENCY_STATES`, `API_AUDIT_AGG_KINDS`.

### Segnalino «contatto modificato»

Nel CRM non esiste una timeline del cliente né un evento per le modifiche ai dati anagrafici, quindi è stata aggiunta la colonna `customer.contactChangedByServiceAt` (timestamp ms, nullable). Il Task 5 la scrive quando un account di servizio cambia l'**email** del cliente (`now`); il Task 8 la legge alla proposta di un'azione: se è valorizzata ed è negli ultimi 7 giorni imposta `api_action.contactChangedWarning = true` (e/o la pagina approvazioni la confronta con `now`). Una modifica fatta da una persona non la azzera: se serve, decide il Task 5.

### Impostazione

Chiave `api` del blocco impostazioni: `Settings.api = { enabled: boolean }`, default `{ enabled: false }`. Tipo `ApiSettings` e `DEFAULT_SETTINGS.api` in `src/domain/defaults.ts`, schema `apiSettingsSchema` in `src/domain/settings-validation.ts`, `api: apiSettingsSchema.partial()` nel `patchSchema` di `src/server/settings.ts`. Si legge con `getSettings(db).api.enabled`, si scrive con `updateSettings(db, { api: { enabled } })`.

## Account di servizio

- `createServiceAccount(db, { name }, byAdminId)`: solo un admin (altrimenti `UserError`), nome validato con `personNameSchema`, id UUID, email `agente-<slug>-<rand4>@service.invalid` (slug con `-`; ritenta con un altro suffisso se l'email esiste), `role` "user", `isService` true, `notifyPush`/`notifyEmail` false, nessuna riga `account`. Restituisce `{ id, name, email, active, createdAt }`.
- `renameServiceAccount(db, id, { name })`, `setServiceAccountActive(db, id, active, now = new Date())` (usa `banned`/`banReason`; la disattivazione annulla in transazione le `api_action` `pending` dell'account, con `status = cancelled` e `decidedAt = now`), `listServiceAccounts(db)`. Tutte rifiutano un id che non sia un account di servizio (`SERVICE_ACCOUNT_NOT_FOUND`).
- Gestione utenti umani: `listTeam` esclude gli account di servizio e `getMember` (usato da cambio ruolo, disattivazione e reset password) li tratta come «Utente non trovato». `setServiceAccountActive` non passa da better-auth (non ha sessioni da chiudere).

## Esclusioni dai flussi umani

- `getActiveUserIds` (assegnatari di default e validazione), `listUsers` (filtri e selettori in UI, via `job-list`), `ticket` `assigneeList`, `notify` (push ed email), `listTeam` e `getMember`, `assertPerson`.
- Controllati e lasciati invariati: `events.assertAssignees` e `tasks.assertActive` (validano un id già deciso, e l'agente deve poter creare attività ed eventi come sé stesso); i destinatari degli avvisi di uptime e health (solo admin o id scelti, e comunque passano da `notify`); il feed iCal (l'account non ha `icalToken`); la sincronizzazione Google (richiede un link creato da una persona).
- Login: `databaseHooks.session.create.before` in `src/lib/auth-core.ts` restituisce `false` se l'utente è `isService`, quindi nessuna sessione, qualunque sia il percorso. Seconda barriera: nessuna riga `account`.

## Test

`tests/unit/service-accounts.test.ts`: 12 test, verdi.
- Login: un account di servizio con password non ottiene la sessione, una persona sì. RED verificato: con l'hook neutralizzato (`return;`) il test fallisce, poi ripristinato.
- `assertPerson`: rifiuta l'account di servizio, accetta la persona.
- Servizio: creazione (email, ruolo, nessun `account`, suffisso diverso), solo admin, nome validato, rinomina, disattivazione con annullo delle azioni pending solo dell'account interessato, riattivazione, elenco.
- Esclusioni: `getActiveUserIds`, `listUsers`, `listTeam`, reset password e disattivazione rifiutati, `notify` (con controllo positivo sulla persona).
- Impostazione `api.enabled` (default, scrittura, validazione) e colonna `contactChangedByServiceAt`.
- Il servizio e gli altri test sono stati scritti insieme al codice dopo il primo run rosso per modulo mancante; il RED dell'hook è stato dimostrato a parte, come sopra.

Verifiche: `npx tsc --noEmit -p .` pulito; eslint sui file toccati senza errori (un warning preesistente in `settings.ts:146`, `_ignored`); suite completa: 2618 passed, 4 skipped (base 2606 + 12 nuovi).

## File toccati

- `src/db/schema.ts`, `drizzle/20261208143756_api_esterna/{migration.sql,snapshot.json}`
- `src/domain/defaults.ts`, `src/domain/settings-validation.ts`, `src/server/settings.ts`
- `src/lib/auth-core.ts`
- `src/server/api/service-accounts.ts` (nuovo)
- `src/server/mail/drafts.ts`, `src/server/active-users.ts`, `src/server/job-list.ts`, `src/server/notify.ts`, `src/server/users.ts`, `src/server/tickets/staff.ts`
- `tests/unit/service-accounts.test.ts` (nuovo), `CHANGELOG.md`, `docs/api/reports/task-1.md`

## Autoverifica

- Il diff non lascia righe con terminatori misti: i file del repo sono CRLF nella working copy (autocrlf) e le modifiche rispettano il formato.
- `api_audit_agg.subject` si discosta dalla lettera di §10 (`apiKeyId` o `ip`): motivo sopra.
- `api_key.expiresAt` è not null (la scadenza è obbligatoria per la spec §3).
- `setServiceAccountActive` ha un quarto parametro opzionale `now` (per i test).
- Gli account di servizio non sono assegnabili nemmeno via API (`getActiveUserIds` li esclude dalla validazione di `assignees`): coerente con «niente assegnatari di default», ma se la v1 dovesse permettere di assegnare l'agente stesso a un progetto, va aperta una via dedicata.

## Dubbi

- Nessun blocco. Il Task 2 deve decidere come `lastUsedAt` e le quote usano `api_key.quotas` (la colonna contiene i limiti, l'uso sta in `api_quota`).
