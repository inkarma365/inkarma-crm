# Task 6: progetti (senza notifica), attività, eventi

Stato: DONE_WITH_CONCERNS (vedi «Dubbi»).

## Cosa è stato fatto

Operazioni nel registro: `src/server/api/ops/{jobs,tasks,events}.ts`. DTO in `src/server/api/dto/{jobs,tasks,events}.ts`. Letture dei progetti (lista a cursore, dettaglio) in `src/server/api/job-read.ts`. L'indice del registro non è stato toccato.

| Operazione | Endpoint | Scope |
|---|---|---|
| `jobs.list` | `GET /jobs?status=&customerId=&assigneeId=&updatedSince=&cursor=&limit=` | `jobs:read` |
| `jobs.get` | `GET /jobs/{id}` (+ ETag) | `jobs:read` |
| `jobs.create` | `POST /jobs` (201) | `jobs:write` |
| `jobs.update` | `PATCH /jobs/{id}` (If-Match) | `jobs:write` |
| `jobs.notes.create` | `POST /jobs/{id}/notes` (201) | `jobs:write` |
| `jobs.status.change` | `POST /jobs/{id}/status` (If-Match) | funzione: `jobs:write`, più `jobs:close` se `isTerminal(to)` (chiuso, annullato) |
| `jobs.assignees.add` / `.remove` | `PUT` / `DELETE /jobs/{id}/assignees/{userId}` | `jobs:write` |
| `jobs.attachments.create` | `POST /jobs/{id}/attachments` (multipart, 201) | `jobs:write`, quota `upload_bytes` |
| `tasks.list` | `GET /tasks?mine=&jobId=&status=&cursor=&limit=` | funzione: `tasks:read`, con `jobId` anche `jobs:read` |
| `tasks.create` / `.update` | `POST /tasks`, `PATCH /tasks/{id}` (If-Match) | `tasks:write` |
| `tasks.complete` / `.reopen` | `POST /tasks/{id}/complete\|reopen` | `tasks:write` |
| `events.list` | `GET /events?from=&to=&cursor=&limit=` | `calendar:read` |
| `events.create` / `.update` | `POST /events`, `PATCH /events/{id}` (If-Match) | `calendar:write` |

### Decisioni

- **Stato senza notifica.** `changeStatusManually` (nuovo, `src/server/quote.ts`) chiama `changeStatus` con `sendEmail: false`. La risposta è solo il dettaglio del progetto: nessun URL WhatsApp, nessun link. L'insieme dei terminali viene da `isTerminal` (`src/domain/status.ts`): `chiuso` e `annullato`. Riaprire (stato non terminale) richiede solo `jobs:write`.
- **`manualStatusError` nel servizio.** Prima stava solo nell'action. Ora `changeStatusManually` la valuta dentro la transazione del cambio di stato, sullo stato reale del progetto, dopo il controllo del chiamante (If-Match). L'action `changeStatusAction` usa la stessa funzione (nessuna duplicazione). Conseguenza: se il progetto è cambiato nel frattempo, l'action risponde con il messaggio di stato scaduto prima di quello del preventivo (prima era il contrario). Mappatura API: `proposta_inviata` → 422 `unprocessable`; `approvato`/`rifiutato` da `proposta_inviata` → 409; stesso stato → 409.
- **If-Match dentro la scrittura** (stesso schema di Task 5): `editJob` (`opts.check`, `expectedUpdatedAt` ora opzionale), `changeStatus` (hook `inTransaction` già esistente), `updateTask` (ultimo parametro `check`), `updateEvent` (ultimo parametro `check`). Le firme esistenti restano valide.
- **ETag del progetto** = hash di: campi del progetto, `categoryIds`, `serviceIds`. **Esclusi** `updatedAt`, assegnatari, note, attività, foto: una nota (che sposta `updatedAt`) scritta dall'agente non invalida il suo stesso ETag (test dedicato). Lo calcola il GET; le scritture ritornano l'header `ETag` col nuovo valore.
- **Attività e eventi: ETag anche nella lista.** Non esiste un GET di dettaglio nella spec §12: ogni elemento di `tasks.list`/`events.list` porta il campo `etag` (da usare in `If-Match`); le risposte di scrittura mettono lo stesso valore nell'header `ETag`. L'ETag copre solo i campi propri, mai le informazioni del progetto (che dipendono dagli scope).
- **Token pubblico.** `createJob` lo crea come sempre; non compare in nessuna risposta né in `api_idempotency` (test: la riga di idempotenza non contiene il token). I DTO sono allowlist: niente `publicToken`, `signToken`, firma, dati del preventivo.
- **Cross-scope (§4).** `customerName` nel progetto solo con `customers:read` (resta `customerId`); le attività nel dettaglio progetto solo con `tasks:read`; `job {code,title,status}` nelle attività solo con `jobs:read` (resta `jobId`); `job {code}` negli eventi con `jobs:read`, `customerName` anche con `customers:read`. Le note del progetto sono in `untrusted: {body}`; da ogni nota si tolgono gli IP (le note archiviano risposte ai preventivi e firme con «IP x.x.x.x»); senza `customers:read` gli indirizzi email scritti in una nota (es. «Scheda inviata a ...») diventano `[email hidden]`. Gli allegati del dettaglio sono solo le foto (le immagini di firma restano fuori).
- **Assegnatari.** `PUT` aggiunge (notifica interna come dalla UI), `DELETE` toglie un'assegnazione (nota in timeline, l'ultimo assegnatario resta: 409). Una persona non attiva, bannata, un account di servizio o inesistente → 422 `fields.userId` (`getActiveUserIds`). Anche per attività (`assigneeId`) ed eventi (`assigneeIds`) l'API accetta solo l'account di servizio stesso o persone attive.
- **Foto.** multipart, parte `file`, `bodyKind: "multipart"`, `maxBodyBytes` 9 MiB (corpo; proxy già allineato). Ordine: progetto esistente (404) → parte `file` presente e non vuota (422) → ≤ 8 MB (413) → `ctx.consumeQuota("upload_bytes", size)` → `saveAttachment` (MIME dichiarato + magic bytes). Un file non valido che supera i controlli di dimensione consuma comunque la quota (i byte sono stati ricevuti); è dichiarato in `description`. Nessuna miniatura via API.
- **Attività non accessibili.** `TASK_NOT_FOUND` e `TASK_FORBIDDEN` → 404 su PATCH, complete, reopen (anche con `If-Match: *`: l'accesso viene prima del confronto ETag, dentro la transazione). La lista senza `jobId` mostra solo attività create dall'account o assegnate a lui (`mine=true`: solo assegnate). Con `jobId` mostra tutte le attività del progetto (come la pagina progetto) e richiede anche `jobs:read` (scope a funzione).
- **Eventi.** `from`/`to` `YYYY-MM-DD` Europe/Rome, entrambi inclusi, massimo 92 giorni (93 → 422 `fields.to`; `to` < `from` → 422). Date e orari in uscita: `date`, `startTime`, `endTime` in ora di Roma più `startsAt`/`endsAt` ISO UTC. Creazione/modifica passano per `createEvent`/`updateEvent`: notifiche interne e `deps.calendarChanged` (sincronizzazione Google) identiche a una modifica umana (test con `calendarChanged` finto). `PATCH` non cambia il progetto collegato (il servizio non lo permette): `jobId` nel body è 422. Un evento di un progetto chiuso si può rinominare, non spostare (409).
- **Seam per Task 8.** In `ops/jobs.ts`: commento in testa `TASK 8 SEAM`, `export const jobIdParams`, `requireJob(db, id)`, `viewScopes(ctx)`, `fieldError`, `JOB_NOT_FOUND`, e l'array `jobOps` da cui parte `ops` (appendere lì `jobs.notifyRequests.create`).

## Interfacce per i task successivi

- `src/server/api/ops/jobs.ts`: `jobIdParams`, `requireJob(db, id): Job` (404 se manca), `viewScopes(ctx): { customers, tasks }`, `fieldError(field, message): ApiError`, `JOB_NOT_FOUND`, `ops`.
- `src/server/api/job-read.ts`: `loadJobDetail(db, id, scopes)`, `listJobsPage`, `getJobRow`, `jobEtag(db, job)`, `JOB_STATUS_FILTERS`, tipo `JobViewScopes`.
- `src/server/api/dto/jobs.ts`: `jobSummarySchema`, `jobDetailSchema`, `noteSchema`, `attachmentSchema`, `toJobSummary`, `toNoteDto`, `toAttachmentDto`, `jobEtagCore`. `dto/tasks.ts`: `taskSchema`, `toTaskDto`, `taskEtagCore`, `taskEtag`. `dto/events.ts`: `eventSchema`, `toEventDto`, `eventEtagCore`, `eventEtag`.
- Servizi: `changeStatusManually(db, input: ChangeStatusInput, deps)` in `@/server/quote`; `editJob(..., opts: { byUserId; expectedUpdatedAt?; check? }, deps)`; `updateTask(db, id, patch, byUserId, deps, check?)`; `updateEvent(db, id, input, byUserId, deps, check?)`; `ASSIGNEE_INVALID` (tasks.ts) e `EVENT_ASSIGNEE_INVALID` (events.ts) esportate.
- Nomi MCP: `jobs_list`, `jobs_get`, `jobs_create`, `jobs_update`, `jobs_notes_create`, `jobs_status_change`, `jobs_assignees_add`, `jobs_assignees_remove`, `jobs_attachments_create` (multipart: per MCP serve una decisione di Task 11, vedi Dubbi), `tasks_list`, `tasks_create`, `tasks_update`, `tasks_complete`, `tasks_reopen`, `events_list`, `events_create`, `events_update`.

## Test e risultati

- `tests/unit/api-ops-jobs.test.ts` (23), `api-ops-tasks.test.ts` (12), `api-ops-events.test.ts` (13): happy path, 404, 412 con ETag vecchio (e nessuna scrittura), 428, scope (incluso `jobs:close` con `missingScopes`), campi cross-scope, denylist (`expectNoDenylisted` / `denylistViolations`) su fixture complete (note con IP e email, foto, attività, firma esclusa), replay idempotente di `POST /jobs`, quota upload, 413 oltre 8 MB, magic bytes, intervallo 92/93 giorni, confine del giorno a Roma, ora legale, kick della sincronizzazione Google, notifiche interne. I test di sicurezza generati dal registro (`api-security.test.ts`) coprono le 17 nuove operazioni.
- TDD: codice e test scritti nella stessa sessione (come i Task 2-5), senza RED per modulo. Mutazioni dopo il fatto: (1) `sendEmail: true` nel cambio stato → fallisce «never notifies the customer»; (2) `check` di `updateEvent` disattivato → falliscono i 3 test di modifica. Ripristinate.
- Esiti: `npx tsc --noEmit -p .` pulito; eslint su `src/server/api`, `quote.ts`, `job-edit.ts`, `tasks.ts`, `events.ts`, l'action e i test nuovi pulito. Suite completa `npx vitest run` (senza `--pool=forks`): 168 file passati (1 skipped), **3473 passed, 4 skipped** (base 3190). I test esistenti di quote, status, jobs, tasks, events e delle action passano senza modifiche.

## File toccati

Nuovi: `src/server/api/job-read.ts`, `src/server/api/dto/{jobs,tasks,events}.ts`, `tests/unit/api-ops-{jobs,tasks,events}.test.ts`.
Modificati: `src/server/api/ops/{jobs,tasks,events}.ts`, `src/server/{quote,job-edit,tasks,events}.ts`, `src/app/(app)/progetti/[id]/actions.ts`, `CHANGELOG.md` (sezione «API esterna», CRLF mantenuto). Commit: `cf6515a` (servizi), `f56b080` (operazioni, DTO, test, changelog).

## Auto-revisione

- Completezza rispetto al brief e al §12: tutti gli endpoint di jobs (esclusi `notify-requests`, Task 8), tasks, events. `GET /events` senza filtri per persona (il brief non li chiede).
- Nessuna duplicazione: l'action del cambio stato e l'API usano `changeStatusManually`; il resto passa dai servizi esistenti (`createJob`, `editJob`, `addNote`, `addAssignee`, `removeAssignee`, `saveAttachment`, `addTask`, `updateTask`, `completeTask`, `reopenTask`, `createEvent`, `updateEvent`).
- Errori mappati per costante esportata (`JOB_CLOSED`, `ASSIGNEE_*`, `TASK_*`, `EVENT_*`, `QUOTE_*`) o per tipo (`IntakeFieldError.field`); l'unica stringa letterale è `"Progetto non trovato"` (in più punti dei servizi non esiste una costante): è `JOB_NOT_FOUND` in `ops/jobs.ts`, e gli handler controllano comunque l'esistenza prima.

## Dubbi

1. **Messaggi dei campi in italiano.** Gli errori di validazione sollevati dai servizi (`IntakeFieldError`, Zod italiano di `createJob`/`createEvent`) arrivano in `fields` col testo italiano del servizio; `message` e i mapping miei sono in inglese.
2. **Foto non valida consuma quota** (vedi sopra). Convalidare prima senza scrivere richiederebbe di separare la validazione in `saveAttachment`; non fatto.
3. **MCP e multipart (Task 11).** `jobs.attachments.create` legge `input.raw` (`FormData`): lo strato MCP non ha un corpo multipart. Va deciso se l'operazione è esposta via MCP (ad esempio con un base64 e un adattatore) o esclusa.
4. **Redazione delle note.** La rimozione di IP e indirizzi email dalle note è per espressione regolare: copre le note generate dal CRM (preventivi, firme, scheda inviata), non testo libero scritto da una persona con altri dati del cliente (telefono, indirizzo).
5. **`tasks.list` per progetto** mostra anche attività di altri assegnatari: è la visibilità della pagina progetto, ma richiede `jobs:read`; chi vuole un'attività «non accessibile» invisibile anche lì dovrebbe filtrare per assegnatario.
6. **Ordine dello storico stati** per eventi con lo stesso millisecondo (solo nei test con orologio fisso): ordinati per `at` poi `id`.
7. File nuovi in LF, come i Task 2-5 (git avvisa che li convertirà con `autocrlf`).

## Fix round 1: redazione IP nelle note

Problema (review): la regex `IP\s+[0-9a-fA-F:.]+` cancellava qualunque parola esadecimale dopo «IP» («IP fisso» diventava «isso»), mangiava il punto finale di «IP 1.2.3.4.» e il `.replace(/ ,/g, ",")` globale riscriveva testo non collegato.

Modifica in `src/server/api/dto/jobs.ts`: la regex ora cattura solo il candidato dopo «IP»; la funzione `redactIp` toglie punti e due punti finali dal candidato e lo sostituisce con `[ip hidden]` solo se `node:net` `isIP` lo riconosce come IPv4 valido (4 ottetti 0-255) o IPv6 (incluso IPv4-mapped). Ogni altro carattere resta intatto; il replace globale delle virgole è stato rimosso. Il punto o i due punti finali restano nel testo.

Test nuovo `tests/unit/api-note-redaction.test.ts` (5 test): «IP fisso», «IP del server», «IP 1.2.3.4.», IPv4 con virgola, IPv6, IPv4-mapped, «999.1.1.1» e «1.2.3» non redatti, punteggiatura non toccata.

Comando: `npx vitest run tests/unit/api-note-redaction.test.ts tests/unit/api-ops-jobs.test.ts`
Esito: 2 file passati, 28 test passati. `npx tsc --noEmit -p .` pulito.
