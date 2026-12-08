# Task 4: area admin `/impostazioni/api`

Stato: DONE_WITH_CONCERNS (l'e2e è scritto ma non eseguibile qui, vedi «Dubbi»).

## Cosa è stato fatto

- Pagina `/impostazioni/api` (interruttore, account di servizio, chiavi) e sottopagina `/impostazioni/api/registro`, più `GET /impostazioni/api/registro/export` (CSV).
- Voce «API esterna» in `settings-nav` (attiva anche sulle sottopagine).
- Action admin in `src/app/(app)/impostazioni/api/actions.ts`, tutte tramite un unico wrapper `write()`: `requireAdmin()`, poi la verifica della sessione recente, poi la scrittura.
- Notifiche a tutti gli admin da parte delle action su creazione, revoca e riduzione degli scope (`keys.ts` non ha dipendenze di notifica, come da Task 2).
- Voce «Novità» n. 13 (solo admin; il test `news.test.ts` vieta il gergo, quindi il testo non dice «API»).

## Interfacce

- `src/lib/recent-session.ts`: `RECENT_SESSION_MS` (15 min), `sessionWriteProblem(session, now): string | null` (pura), `recentSessionProblem(now?): Promise<string | null>` (legge la sessione completa con `auth.api.getSession`, non `getSessionUser`), messaggi `RECENT_LOGIN_MESSAGE` e `IMPERSONATION_MESSAGE`. Nessun redirect: l'action risponde `{ ok: false, error }`. Senza sessione, o con `createdAt` non valido, vale come sessione vecchia.
- `src/server/api/admin.ts`: `listApiKeys(db, now): KeyRow[]` (chiave senza hash, nomi di account/creatore/revocatore, `status`, `preset`, chiamate ed errori a 24 ore, uso quote di oggi), `presetLabel`, `keyStatus`, `adminIds`, `notifyAdmins(db, notify, {title, body, tag})` (non lancia), `listMailboxes`, `serviceMailAccess`, `setServiceMailAccess(db, admin, serviceUserId, mailAccountId, allowed)`, `queryAudit(db, filters, {limit, offset})`, `auditCsv(db, filters)`, `csvCell`, `AUDIT_STATUS_FILTERS`, `AuditFilters`.
- Action (`"use server"`, risultato `ApiActionResult<T>`): `createServiceAccountAction`, `renameServiceAccountAction`, `setServiceAccountActiveAction`, `setServiceMailAccessAction`, `createKeyAction` (restituisce `{ plaintext, keyId }`, il segreto una sola volta), `updateKeyAction`, `revokeKeyAction`, `setApiEnabledAction`.
- Componenti in `src/components/settings/api/`: `api-switch-card`, `accounts-card`, `keys-card`, `new-key-dialog`, `edit-key-dialog`, `scope-picker`, `quota-fields`.

## Decisioni

- **Accesso alle caselle: riuso parziale, dichiarato.** L'editor ACL di Posta (`caselle/actions.ts`) è per casella e lavora sull'elenco `listTeam`, da cui gli account di servizio sono esclusi apposta (Task 1): non si può riusare com'è. Ho usato la variante minima ammessa dal ruling: un dialog con una checkbox per casella (`CheckRow`, componente già usato da Posta) che chiama `setServiceMailAccess`, il quale a sua volta legge `getAccountAccess` e riscrive con `setAccountAccess` le altre righe invariate (stesse preferenze `notify`), aggiungendo/togliendo solo l'account di servizio con `notify = false`. Quindi il servizio e la tabella `mail_account_access` sono quelli esistenti; non c'è un secondo sistema di ACL.
- **Sessione recente**: l'ordine è `requireAdmin` (redirect/403 come ogni pagina admin) e poi il controllo; i messaggi sono in italiano e distinti (login vecchio / impersonificazione). Vale per tutte le scritture, interruttore compreso. Le letture (pagina, registro, export) richiedono solo l'admin.
- **Notifica alla riduzione**: solo se il numero di scope cala (la modifica di nome, CIDR o quote non avvisa). Revoca ripetuta di una chiave già revocata riavvisa (idempotente lato servizio, l'avviso non è deduplicato).
- **Registro**: filtri via query string (`chiave`, `stato`, `operazione`, `dal`, `al`, giorni Europe/Rome), 50 righe per pagina; l'export usa gli stessi filtri e al massimo 50.000 righe. Il filtro `operazione` è una sottostringa con `LIKE ... ESCAPE`. CSV con BOM, CRLF e celle che iniziano per `= + - @`, tab o CR prefissate da un apice.
- **Chiave in chiaro**: mostrata solo nel dialog di creazione (campo di sola lettura, Copia, `UnsavedGuard` e chiusura bloccata finché non si preme «Ho copiato la chiave»). La pagina passa al client una proiezione esplicita senza `secretHash`.
- **UI**: shadcn esistenti e i campi di `src/components/mail/settings/fields.tsx` (`FormField`, `CheckRow`, `NativeSelect`, `FormError`), controlli da 44 px su telefono. Le quote su upload/download si modificano in MB.
- **Playwright**: `playwright.config.ts` passa `API_KEY_PEPPER` al server e2e; il server gira con `NODE_ENV=production`, dove `getPepper` senza variabile lancia.
- Nessuna nuova dipendenza.

## Test

`tests/unit/api-admin-actions.test.ts`: 16 test, verdi.
- `sessionWriteProblem`: 14 min ok; 15 min esatti, vecchia, assente, malformata rifiutate; impersonificata rifiutata anche se nuova.
- Action: non admin respinto prima di toccare il DB; sessione vecchia, impersonata e assente rifiutate con messaggio, senza modifiche né notifiche; creazione account e chiave con segreto una sola volta e notifica a entrambi gli admin; revoca con notifica; riduzione che avvisa, modifica del nome che non avvisa, allargamento rifiutato; regola di separazione; interruttore e disattivazione account; accesso casella che conserva le altre righe e il rifiuto per un non-account-di-servizio.
- Registro e CSV: filtri per chiave, stato, operazione (compreso `%` letterale), giorni; neutralizzazione delle formule e delle virgolette; riconoscimento dei preset.
- TDD: scritti insieme al codice (stesso limite dei task 2 e 3), il RED per modulo mancante non è stato isolato. Il test `news.test.ts` esistente ha fatto da RED reale per il testo della Novità (conteneva «API»).

Verifiche: `npx tsc --noEmit -p .` pulito; eslint sui file toccati senza errori (restano warning preesistenti in `src/server/tickets/core.ts`); suite completa dopo la correzione della Novità, vedi sotto; `next build` riuscito durante l'avvio del server e2e (le pagine nuove compilano).

## e2e

`tests/e2e/api-keys.spec.ts` (solo desktop, come gli altri flussi lunghi): l'operatore riceve 403 su pagina, registro ed export; l'admin accende l'interruttore, crea un account e una chiave (segreto una volta, la riga mostra solo il `keyId`), `GET /api/v1/me` risponde 200 con la chiave e 401 senza, la revoca con conferma, `/me` risponde 401, il registro mostra la chiamata e l'export CSV è 200.

**Non eseguito in questo ambiente.** Il comando `E2E_PORT=3147 npx playwright test tests/e2e/api-keys.spec.ts --project=desktop` ha costruito e avviato il server (webServer ok), ma il browser non parte:

`chrome-headless-shell: error while loading shared libraries: libnspr4.so: cannot open shared object file: No such file or directory`

Mancano le librerie di sistema di Chromium (serve `playwright install-deps` con permessi root). I selettori dell'e2e sono quindi non verificati contro il DOM reale: è il rischio principale.

## File toccati

Nuovi: `src/server/api/admin.ts`, `src/lib/recent-session.ts`, `src/app/(app)/impostazioni/api/{page.tsx,actions.ts,registro/page.tsx,registro/filters.ts,registro/export/route.ts}`, `src/components/settings/api/*.tsx` (7 file), `tests/unit/api-admin-actions.test.ts`, `tests/e2e/api-keys.spec.ts`.
Modificati: `src/components/settings/settings-nav.tsx`, `src/domain/news.ts`, `playwright.config.ts`, `CHANGELOG.md`.
Fine riga: i file esistenti CRLF sono stati modificati preservando CRLF; i file nuovi sono LF.

## Autoverifica

- Ogni pagina, action e route chiama `requireAdmin()` da sé (il layout è solo UX).
- Nessun segreto o hash verso il browser; l'export non include corpi né query (la tabella non li ha).
- `api_audit_agg` non è mostrato nel registro (la spec chiede la tabella delle richieste); gli aggregati servono alle anomalie, per un'eventuale notifica futura.
- Le notifiche di anomalia (§3, «al massimo una per chiave all'ora») non erano nel brief del Task 4: non implementate.

## Dubbi

- e2e non eseguito (sopra): va lanciato in un ambiente con le librerie del browser.
- La scadenza imminente è già notificata dal worker (Task 2); qui non cambia nulla.
- Le notifiche di anomalia 401/403/429 raggruppate (spec §3/§10) restano da fare: nessun task assegnato finora, da decidere dal controller.

## Fix round 1

Problema (review): nell'e2e `plaintext.split("_")[2]` è sbagliato, perché il segreto base64url di 43 caratteri può contenere `_`: se inizia con `_` il pezzo è vuoto e `not.toContainText("")` fallisce sempre, e un pezzo di 1-2 caratteri potrebbe combaciare per caso col testo della riga.

Modifica in `tests/e2e/api-keys.spec.ts`: la chiave si scompone con la stessa regex stretta del server, `/^inkcrm_([a-z2-7]{12})_([A-Za-z0-9_-]{43})$/`, e si asserisce che `keyId` sia nella riga e che l'intero segreto di 43 caratteri (`secretPart`) non ci sia.

Verifiche: `npx tsc --noEmit -p .` esito 0, nessun output; `npx eslint tests/e2e/api-keys.spec.ts` esito 0, nessun output. L'e2e resta non eseguibile qui (libnspr4 mancante).
