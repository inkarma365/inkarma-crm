# Sincronizzazione con Google Calendar — progetto

Stato: progetto approvato (2026-12-08). Direzione scelta dal titolare: **bidirezionale + nuovi eventi**.

## Obiettivo

Ogni persona del team collega dal **Profilo** il proprio account Google, lo stesso che usa sul telefono.
Il CRM crea in quell'account un calendario dedicato **«inKarma CRM»** e ci scrive gli appuntamenti
assegnati a quella persona, con i promemoria. Google Calendar sul telefono mostra così i suoi
promemoria nativi, in aggiunta alle notifiche push del CRM (che restano invariate).

Le modifiche fatte dal telefono **in quel calendario** tornano nel CRM:

| Azione su Google (calendario «inKarma CRM») | Effetto nel CRM |
|---|---|
| Sposti o rinomini un appuntamento del CRM | L'appuntamento del CRM si aggiorna (come se lo avessi modificato tu: gli altri assegnatari ricevono «Appuntamento spostato»). |
| Cancelli un appuntamento del CRM | Vieni tolto dagli assegnatari. Se eri l'unico, l'appuntamento viene eliminato. |
| Crei un nuovo evento nel calendario «inKarma CRM» | Diventa un appuntamento del CRM (tipo «appuntamento», senza progetto, assegnato a te). |
| Crei un evento ricorrente | Non importato (il CRM non ha ricorrenze); resta solo su Google. |
| Modifichi un evento in un altro calendario Google | Nessun effetto: il CRM vede solo il proprio calendario. |

Regole di conflitto: il CRM è la fonte principale.

- Se un appuntamento è cambiato sia nel CRM (non ancora inviato a Google) sia su Google, **vince il CRM**.
- Se il CRM rifiuta la modifica arrivata da Google (per esempio uno spostamento su un progetto chiuso, o un titolo troppo lungo), al giro successivo la versione del CRM sovrascrive quella di Google.

Il feed ICS esistente resta: serve ad Apple Calendar e a chi non collega Google. Chi collega Google
deve togliere l'iscrizione ICS da Google Calendar, altrimenti vede ogni appuntamento due volte. La UI lo dice.

## Scelte tecniche

### OAuth, senza librerie Google

- Il flusso OAuth 2.0 «web server» è scritto a mano con `fetch`, con PKCE (S256) e `state`. Nessuna dipendenza `googleapis`.
- Better Auth non va usato: esporrebbe route di `/api/auth` oggi chiuse (`src/lib/auth-routes.ts`) e salverebbe i token in chiaro nella tabella `account`.
- Scope: `openid email https://www.googleapis.com/auth/calendar.app.created`. È il privilegio minimo: il CRM vede e modifica **solo i calendari creati da lui**, mai il resto del calendario della persona.
- Parametri dell'URL di autorizzazione: `access_type=offline`, `prompt=consent`, `include_granted_scopes=false`.
- Con il consenso granulare la persona può togliere lo scope calendario. Il callback verifica che `scope` nella risposta del token contenga `calendar.app.created`; altrimenti mostra un errore chiaro.
- L'email dell'account Google si legge dal payload dell'`id_token` restituito dal token endpoint. Si decodifica senza verificare la firma, perché arriva direttamente da Google su TLS: va scritto in un commento.
- Il refresh token viene cifrato con `encryptSecret(token, getSecretsKey(), "google-calendar:" + userId)` (AES-GCM v2 con AAD, come `src/server/files/shares.ts`).
- L'access token resta solo in memoria: una cache `Map` per utente, scaduta 60 secondi prima di `expires_in`.
- Disconnessione:
  - revoca il token (`POST https://oauth2.googleapis.com/revoke`);
  - elimina il calendario «inKarma CRM» da Google;
  - cancella le righe locali.

  Tutte le chiamate sono best effort: un errore di Google non blocca la disconnessione locale.
- `invalid_grant` durante il refresh significa token revocato, scaduto o cambio password. Il collegamento passa a `status = "revoked"` e la persona riceve **una sola** notifica (push/email via `deps.notify`): «Google Calendar scollegato: ricollegalo dal Profilo».

### Configurazione (variabili d'ambiente)

- `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET`: facoltative. Se mancano, la sezione del profilo dice «Non configurato: chiedi all'amministratore» e il worker non fa nulla. `deploy-env.ts` dà un **avviso** (non un errore).
- Redirect URI: `${publicBaseUrl()}/api/google-calendar/callback`, da registrare identica nella Google Cloud Console.
- Tutte vanno in `DEPLOY_ENV_KEYS`, `.env.example` e `docs/deploy.md`.
- `docs/deploy.md` spiega la configurazione nella Google Cloud Console:
  - abilitare la Google Calendar API;
  - configurare la schermata di consenso: tipo **Esterno**, oppure **Interno** se l'account è Google Workspace;
  - creare un client OAuth «Applicazione web» con il redirect URI.
- **Trappola** da scrivere in `docs/deploy.md`: con la schermata di consenso in stato «Testing» Google fa scadere i refresh token **dopo 7 giorni**. Bisogna pubblicarla («In production»). Senza verifica Google mostra l'avviso «app non verificata» (si prosegue con «Avanzate»): va bene per il team interno, fino a 100 utenti.

### Dati (nuove tabelle, migrazione `drizzle/…_google_calendar`)

```ts
// un collegamento per utente
export const googleCalendarLink = sqliteTable("google_calendar_link", {
  userId: text("userId").primaryKey(),               // = user.id (nessuna FK, come event_assignee)
  googleEmail: text("googleEmail").notNull(),
  refreshTokenEnc: text("refreshTokenEnc").notNull(), // encryptSecret, AAD "google-calendar:<userId>"
  calendarId: text("calendarId"),                     // null finché il calendario non è creato
  syncToken: text("syncToken"),                       // nextSyncToken di events.list; null = sync completa
  status: text("status", { enum: ["active", "error", "revoked"] }).notNull().default("active"),
  lastError: text("lastError"),                       // messaggio italiano breve per la UI, mai token
  lastSyncAt: ts("lastSyncAt"),
  timedReminderMin: integer("timedReminderMin"),      // null = nessun promemoria; default 30
  allDayReminderMin: integer("allDayReminderMin"),    // minuti prima della mezzanotte d'inizio; default 900 (= 9:00 del giorno prima)
  connectedAt: ts("connectedAt").notNull(),
});

// mappa evento CRM <-> evento Google, per utente
export const googleEventLink = sqliteTable("google_event_link", {
  userId: text("userId").notNull(),
  eventId: text("eventId").notNull(),                 // NESSUNA FK: l'evento CRM può sparire e la riga serve per cancellarlo su Google
  googleEventId: text("googleEventId").notNull(),
  etag: text("etag"),                                 // etag dell'ultima versione scritta o letta da noi
  hash: text("hash"),                                 // sha256 del payload Google inviato; null = da reinviare
  updatedAt: ts("updatedAt").notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.eventId] }),
  uniqueIndex("google_event_link_gid_idx").on(t.userId, t.googleEventId),
]);
```

### Mappatura CRM → Google (`src/domain/google-event.ts`, puro e testato)

- **ID Google deterministico**: l'uuid dell'evento CRM senza trattini, in minuscolo. È esadecimale, quindi è un sottoinsieme di base32hex: Google accetta id scelti dal client lunghi 5–1024 caratteri.
  - Se un `insert` va in timeout o il processo si ferma, al giro dopo l'`insert` risponde 409 e si fa `patch`: il risultato è idempotente.
  - Un evento cancellato su Google occupa ancora l'id: `patch` con `status: "confirmed"` lo ripristina.
- `summary` = titolo del CRM, **senza prefissi**, altrimenti il titolo modificato dal telefono andrebbe ripulito.
- `description` (generata, non sincronizzata all'indietro), poche righe in italiano:
  - il tipo (es. «Consegna»);
  - progetto e cliente, se c'è;
  - la linea di lavoro;
  - gli altri assegnatari;
  - il link `Apri nel CRM: <baseUrl>/calendario?d=YYYY-MM-DD`, oppure il link al progetto (`projectHref`).
- Orari:
  - eventi con orario: `start: { dateTime: ISO UTC, timeZone: "Europe/Rome" }`, e `end` allo stesso modo; se `endsAt` è null, inizio + `KIND_DURATION`;
  - eventi di tutto il giorno: `start: { date: romeDateKey(startsAt) }`, `end: { date: romeDateKey(endsAt) }`. La fine è esclusiva in entrambi i sistemi.
- `reminders: { useDefault: false, overrides: [{ method: "popup", minutes }] }` dalle preferenze del collegamento: `timedReminderMin` per gli eventi con orario, `allDayReminderMin` per quelli di tutto il giorno. Con preferenza null, `overrides: []`.
  - Non si usano i promemoria predefiniti del calendario: con lo scope `calendar.app.created` non si può modificare `calendarList.defaultReminders`.
- `colorId` per tipo (scelta fissa, documentata nel codice): consegna → "11" (rosso), scadenza → "6" (arancio), appuntamento → "9" (blu), promemoria → "5" (giallo).
- `extendedProperties.private`: `{ crmEventId: <uuid>, crm: "inkarma" }`.
- `source`: `{ title: "inKarma CRM", url: <link> }`.
- `hashOf(payload)`: sha256 del JSON con chiavi ordinate. Se cambiano le preferenze dei promemoria cambia l'hash di tutti gli eventi, che vengono reinviati da soli.

### Mappatura Google → CRM (stesso file)

- `fromGoogle(g)` restituisce `{ title, allDay, date, startTime?, endTime? }` nel formato di `EventInput` (ora di Roma), oppure `null` se l'evento non è importabile:
  - ha `recurrence` o `recurringEventId`;
  - non ha `start`;
  - dura più giorni con orario: il CRM modella un evento con orario dentro un solo giorno (`eventInput` ha una sola `date`), quindi si scarta e la versione del CRM vince;
  - è di tutto il giorno ma copre più giorni: il CRM fa un giorno solo, e `instants()` dà fine = giorno + 1. Si scarta allo stesso modo.
- Titolo vuoto → «(senza titolo)». Titolo oltre 120 caratteri → troncato a 120 per gli eventi nuovi. Per gli eventi esistenti lo stesso troncamento: niente rifiuti silenziosi.
- Il confronto con il CRM avviene solo su titolo, tutto-il-giorno, inizio e fine. Gli altri campi (kind, workspace, jobId, assegnatari) restano quelli del CRM.

### Motore di sincronizzazione (`src/server/google-calendar/sync.ts`)

`syncUser(db, userId, deps, google)` esegue, nell'ordine **pull** poi **push**. Più esecuzioni per lo stesso utente non si sovrappongono: un lock in memoria per `userId` con flag «rerun», perché c'è un solo processo pm2 (vedi `monitor-worker.ts`).

0. Prepara il collegamento.
   - Se `status = "revoked"` non fa nulla.
   - Ottiene l'access token.
   - Se `calendarId` è null, crea il calendario: `POST /calendars` con `{ summary: "inKarma CRM", timeZone: "Europe/Rome", description }`.
   - Se un'operazione risponde 404 sul calendario (cancellato dal telefono), azzera `calendarId`, `syncToken` e tutte le `googleEventLink` dell'utente, e ricrea il calendario al giro dopo.
1. **Pull**: `GET /calendars/{id}/events?syncToken=…&showDeleted=true&maxResults=250`, con paginazione via `pageToken`. Senza syncToken fa una lista completa, solo con `showDeleted=true`. 410 Gone → azzera `syncToken` e ricomincia con una lista completa. Alla fine salva `nextSyncToken`. Per ogni evento Google `g`:
   - **Con `extendedProperties.private.crmEventId`** (o con un id che trova una `googleEventLink`):
     - Nessun evento CRM, oppure l'utente non è più assegnato → ignora. La riga link verrà gestita dal push.
     - `g.etag === link.etag` → è una nostra scrittura: salta.
     - `g.status === "cancelled"` → se l'utente è l'unico assegnatario chiama `deleteEvent(db, id, userId, deps)`, altrimenti `updateEvent` con gli assegnatari meno l'utente. Poi cancella la riga link.
     - Altrimenti calcola `fromGoogle(g)`.
       - È null o uguale al CRM → aggiorna solo `link.etag`.
       - Conflitto: l'hash del payload attuale del CRM è diverso da `link.hash`, quindi il CRM è cambiato e non è ancora stato inviato → non applicare. Vince il CRM: il push sovrascriverà.
       - Altrimenti chiama `updateEvent(db, id, { ...input attuale del CRM, ...campi da Google }, userId, deps)`. Se va a buon fine, `link.etag = g.etag` e `link.hash = hashOf(payload nuovo)`. Così il push non reinvia a questo utente, mentre gli altri assegnatari vengono aggiornati.
       - Se lancia `UserError` o `ZodError`, registra l'avviso e mette `link.hash = null`: il push rimette la versione del CRM.
   - **Senza crmEventId e senza link** (nuovo evento creato dal telefono), con `status ≠ "cancelled"` e `fromGoogle(g)` non null:
     1. Chiama `createEvent(db, { ...input, kind: "appuntamento", workspace: null, jobId: null, assigneeIds: [userId] }, userId, deps)`.
     2. Crea il link con `googleEventId = g.id`.
     3. Fa `patch` di `g` con il payload completo del CRM, che aggiunge `crmEventId`, i promemoria e la descrizione. Salva etag e hash.
     - L'id Google di questi eventi non è quello deterministico: il link lo registra.
2. **Push** (riconciliazione):
   - Insieme desiderato: gli eventi assegnati all'utente (`listEvents` con `userId`) da `now − 30 giorni` a `now + 365 giorni`.
   - Per ogni evento desiderato si calcola il payload e il suo hash:
     - nessun link → `insert` con id deterministico; se risponde 409, `patch`. Salva il link con etag e hash;
     - link presente con hash diverso → `patch`; se risponde 404 o 410, `insert`.
   - Ogni link il cui evento CRM non esiste più, o non è più assegnato all'utente → `DELETE` su Google (404 e 410 vanno bene), poi cancella il link.
   - I link di eventi ancora assegnati ma fuori finestra (passati) restano intatti: lo storico resta su Google.
3. Esito:
   - aggiorna `lastSyncAt`;
   - se va bene, `status = "active"` e `lastError = null`;
   - se fallisce, `status = "error"` e `lastError` = messaggio italiano breve;
   - `invalid_grant` → `status = "revoked"` e una sola notifica.
   - 429, oppure 403 con `rateLimitExceeded` o `userRateLimitExceeded` → interrompe il giro senza segnare errore; riprende al giro dopo.

Attivazione:

- **Worker**: nuovo step in `monitor-worker.ts`, `{ name: "google calendar", interval: 2 min }` → `runGoogleCalendarSync(db, deps)`. Sincronizza in sequenza ogni collegamento `active` o `error` di utenti non bannati. Se il client non è configurato non fa nulla.
- **Subito dopo le modifiche del CRM**: aggiungere a `Deps` il campo **opzionale** `calendarChanged?: (userIds: string[]) => void`. `createEvent`, `updateEvent` e `deleteEvent` lo chiamano dopo la transazione con l'unione degli assegnatari prima e dopo. `getDeps()` lo collega a `kickGoogleCalendarSync(userIds)`, fire-and-forget con `setTimeout(0)`: errori solo nei log.
  - Il campo è opzionale, quindi i test esistenti (`testDeps`) non cambiano.
  - Dentro `syncUser` le chiamate a `createEvent`, `updateEvent` e `deleteEvent` passano deps con `calendarChanged` filtrato senza l'utente in corso. Gli altri utenti vengono invece avviati.
  - `removeFutureJobEvents` (chiusura progetto) non ha deps: ci pensa il worker entro 2 minuti.
- **Accesso a Google iniettato**: `GoogleCalendarClient`, un'interfaccia con i metodi usati, viene creato da `createGoogleCalendarClient({ clientId, clientSecret, fetch })`. I test usano un finto Google in memoria (`tests/helpers/fake-google-calendar.ts`) che implementa `fetch` per gli endpoint usati, compresi syncToken, 410, 409, etag ed errori.

### Web e UI

- `GET /api/google-calendar/connect`:
  - richiede la sessione (`getSessionUser`, altrimenti redirect a `/login`);
  - genera `state` e `code_verifier` casuali e li salva in un cookie httpOnly `gcal_oauth` (`path=/api/google-calendar`, `sameSite=lax`, `secure` in produzione, 10 minuti), firmato con HMAC su `BETTER_AUTH_SECRET` e legato a `userId`;
  - fa redirect 302 a Google.
- `GET /api/google-calendar/callback`: nessun path pubblico nuovo, perché il cookie di sessione c'è.
  1. Verifica la sessione, il cookie e `state`.
  2. Scambia il code e controlla lo scope.
  3. Salva il collegamento. Se l'account Google è un altro, azzera `calendarId`, `syncToken` e i link.
  4. Avvia la sincronizzazione.
  5. Fa redirect a `/profilo?google=collegato#profilo-google`.

  Se fallisce, fa redirect a `/profilo?google=errore&motivo=<codice breve>`. Se l'utente annulla su Google (`error=access_denied`), il codice è `annullato`.
- Profilo: nuova `Section id="profilo-google"` «Google Calendar» sopra o accanto a «Calendario».
  - Non collegato: spiegazione in due frasi e pulsante «Collega Google Calendar» (link a `/api/google-calendar/connect`).
  - Collegato, con le voci:
    - account (email);
    - stato («Sincronizzato · ultimo aggiornamento alle 10:42», «Errore: …», «Scollegato da Google: ricollega»);
    - select «Promemoria per gli appuntamenti» (nessuno, 10 min, 30 min, 1 ora, 2 ore, 1 giorno);
    - select «Promemoria per le scadenze di tutto il giorno» (nessuno, alle 9 del giorno prima, alle 18 del giorno prima, 2 giorni prima alle 9);
    - pulsante «Sincronizza ora»;
    - pulsante «Scollega», con conferma AlertDialog che dice che il calendario «inKarma CRM» verrà rimosso dall'account Google.
  - Avviso: «Se avevi aggiunto a Google il link del calendario qui sotto, rimuovilo per non vedere gli appuntamenti due volte».
  - Server actions in `src/app/(app)/profilo/actions.ts`: `disconnectGoogleCalendarAction`, `updateGoogleRemindersAction`, `syncGoogleCalendarNowAction`. Ognuna chiama `requireUser()` e restituisce `{ ok: true } | { ok: false; error }`.
- Notizie (`src/domain/news.ts`, nuova uscita `n: 7`) e `CHANGELOG.md`.

## Fuori ambito (per ora)

- Webhook push di Google (`events.watch`): il polling ogni 2 minuti con syncToken costa una chiamata per utente e non richiede un endpoint pubblico. Si potrà aggiungere più avanti.
- Ricorrenze, invitati e sale. Note dell'evento: `event.notes` non è usato dal CRM.
- Sincronizzazione degli altri calendari della persona.

## Contratto tra i moduli (per chi implementa in parallelo)

Lato server, `src/server/google-calendar/` (proprietario: agente «backend»):

```ts
// config.ts
export type GoogleCalendarConfig = { clientId: string; clientSecret: string; redirectUri: string };
/** null se GOOGLE_CALENDAR_CLIENT_ID / _SECRET mancano. redirectUri = `${publicBaseUrl()}/api/google-calendar/callback`. */
export function googleCalendarConfig(env?: Record<string, string | undefined>): GoogleCalendarConfig | null;

// oauth.ts
export const GOOGLE_CALENDAR_SCOPES: string;        // "openid email https://www.googleapis.com/auth/calendar.app.created"
export function buildGoogleAuthUrl(cfg: GoogleCalendarConfig, p: { state: string; codeChallenge: string }): string;
export class GoogleOAuthError extends Error { code: "scope_mancante" | "scambio_fallito" | "email_mancante" }
export function exchangeGoogleCode(
  cfg: GoogleCalendarConfig, p: { code: string; codeVerifier: string }, fetchImpl?: typeof fetch,
): Promise<{ refreshToken: string; accessToken: string; expiresAt: Date; email: string }>;

// links.ts
export type GoogleCalendarStatus = {
  googleEmail: string;
  status: "active" | "error" | "revoked";
  lastError: string | null;
  lastSyncAt: Date | null;
  timedReminderMin: number | null;
  allDayReminderMin: number | null;
};
export const TIMED_REMINDER_CHOICES: readonly (number | null)[];   // [null, 10, 30, 60, 120, 1440]
export const ALL_DAY_REMINDER_CHOICES: readonly (number | null)[]; // [null, 900, 360, 2340]
export function getGoogleCalendarStatus(db: Db, userId: string): GoogleCalendarStatus | null;
/** Salva/aggiorna il collegamento dopo il callback (cifra il refresh token). Cambio di account Google → azzera calendarId, syncToken e i link. */
export function saveGoogleCalendarLink(db: Db, userId: string, p: { googleEmail: string; refreshToken: string }, now: Date): void;
/** zod: valori ammessi solo dalle *_CHOICES; UserError italiano altrimenti. Azzera hash dei link → reinvio. */
export function updateGoogleReminders(db: Db, userId: string, raw: { timedReminderMin: number | null; allDayReminderMin: number | null }): void;
/** Revoca + cancella il calendario su Google (best effort) + cancella righe locali. */
export function disconnectGoogleCalendar(db: Db, userId: string, client: GoogleCalendarClient | null): Promise<void>;

// sync.ts
export function getGoogleCalendarClient(): GoogleCalendarClient | null;  // singleton di produzione, null senza config
/** Fire-and-forget: sincronizza subito questi utenti (solo quelli collegati). Mai throw. */
export function kickGoogleCalendarSync(userIds: string[]): void;
/** Sincronizza un utente ora e attende la fine (usata da «Sincronizza ora»). Mai throw: esito nel collegamento. */
export function syncGoogleCalendarUser(db: Db, userId: string, deps: Deps, client: GoogleCalendarClient): Promise<void>;
export function runGoogleCalendarSync(db: Db, deps: Deps): Promise<void>;  // step del worker
```

Lato web (proprietario: agente «web»): `src/server/google-calendar/oauth-state.ts`, cioè cookie `gcal_oauth` e PKCE. Contiene:

- `createOAuthState(userId, secret)` → `{ cookieValue, state, codeChallenge }`;
- `readOAuthState(cookieValue, userId, state, secret)` → `{ codeVerifier } | null`.
