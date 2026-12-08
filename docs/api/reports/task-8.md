# Task 8: coda di approvazione, `/approvazioni`, notify-requests e shares

Stato: DONE_WITH_CONCERNS (l'e2e è scritto ma non eseguibile qui).

## Cosa è stato fatto

| Operazione | Endpoint | Scope | Note |
|---|---|---|---|
| `jobs.notifyRequests.create` | `POST /jobs/{id}/notify-requests` | `jobs:notify` | 202; `kind` = `quote` / `receipt` / `status` |
| `shares.create` | `POST /shares` | `files:share` | 202; non crea share, link né token |
| `actions.list` | `GET /actions?status=&cursor=&limit=` | `jobs:notify` o `files:share` | solo la propria chiave |
| `actions.get` | `GET /actions/{id}` | idem | risposta `{ action }`; di altre chiavi: 404 |

UI: `/approvazioni` (elenco: da approvare, poi ultimi 30 giorni) e `/approvazioni/[id]` con anteprima del contenuto, destinatari, progetto e cliente, nome della chiave proponente, avviso «Contatto modificato via API negli ultimi 7 giorni.», pulsanti «Approva e invia» e «Rifiuta». Voce di menu con badge (`/api/approvazioni/conteggio`), scheda «Approvazioni» in Oggi, notifica agli approvatori via `src/server/notify.ts`.

## Interfacce per i task successivi

`src/server/api/approvals.ts`:
- `proposeAction(db, principal, kind, input, deps: Pick<Deps, "now" | "notify">): Promise<ActionRow>` con `kind` in `quote.send | receipt.send | status.notify | share.create`.
- `approveAction(db, actionId, humanUser, deps): Promise<ApprovalOutcome>` (`{ status: "done" | "failed", error, whatsappUrl }`), `rejectAction(db, id, human, now?)`.
- `listActions(db, { apiKeyId, status?, after?, limit })`, `getAction`, `listActionsFor(db, userId, now) -> { pending, recent }`, `getActionFor`, `pendingCountFor`, `keyNames`.
- `canApprove`, `approverIds`, `isKnownAddress`; costanti `ACTION_EXPIRY_MS`, `CONTACT_WARNING_MS`, `SHARE_MAX_DAYS`, `SHARE_MAX_RECIPIENTS`, `SHARE_MAX_PATHS`, `KIND_LABELS`; errori `ACTION_NOT_FOUND`, `ACTION_NOT_ALLOWED`, `ACTION_ALREADY_DECIDED`.

`src/server/api/approvals-view.ts`: `describeActions`, `describeAction` (view-model per UI, avviso contatto calcolato dal vivo).
`src/server/api/dto/actions.ts`: `actionRefSchema`, `actionSchema`, `actionDetailSchema`, `toActionDto`.
Server action UI: `approveActionAction`, `rejectActionAction` (`requireUser`, poi il servizio).

## Regole rispettate

- Proporre non invia nulla e non crea share, link o token (testato con `MAIL_TRANSPORT=outbox`: l'outbox è vuota fino all'approvazione).
- Approvare riesegue i servizi esistenti con la persona come autore, dopo nuova verifica; ogni discordanza porta a `failed` con errore italiano e nessun invio.
- `result` e DTO non contengono mai token, URL pubblici o URL WhatsApp: il link WhatsApp è restituito solo alla UI e non viene salvato.
- Gli `isService` non possono approvare (controllo nel servizio + test). Doppia approvazione impossibile: UPDATE atomico `WHERE status='pending'`.
- Share: scadenza obbligatoria e <= 30 giorni, <= 5 destinatari, ciascuno noto al CRM (email di un cliente o mittente in casella), altrimenti 422.
- DTO a allowlist, controllati dall'helper denylist. Dati cliente solo con `customers:read`. Risorse non accessibili: 404.
- Gli handler consumano la quota (`approvals`) prima di scrivere. Indice del registro non toccato.

## TDD e prove

- `tests/unit/api-approvals.test.ts`: 27 test (proposta via API, approvazione, rifiuto, doppia approvazione, `isService`, ricontrollo con fallimento, share, view-model, scope, 404 su chiavi altrui).
- Mutation check: togliendo `status='pending'` dall'UPDATE atomico falliscono 3 test.
- `tsc --noEmit` pulito, eslint pulito sui file toccati.
- Suite completa (`npx vitest run`, node 22): 172 file passati, 1 saltato; 3681 test passati, 4 saltati.
- E2E `tests/e2e/approvazioni.spec.ts`: scritto (admin attiva l'API, crea account e chiave con `jobs:notify`, la chiave propone un preventivo: 202 e outbox vuota; l'admin approva in `/approvazioni` e solo allora arriva l'email). NON eseguito: Chromium qui non ha `libnspr4`. Verificati solo tsc ed eslint.

## Decisioni e deviazioni

- Firma `proposeAction(db, principal, kind, input, deps)`.
- `GET /actions/{id}` risponde `{ action }`.
- `status.notify` = cambia lo stato e avvisa il cliente (`proposta_inviata` si raggiunge solo con `quote`).
- Nuova colonna `file_share.proposedByActionId` (migrazione `20261208171058_share_proposta_agente`), mostrata come badge «Proposta dall'agente» in `/file/condivisioni/[id]`.
- Se il processo cade durante l'esecuzione, la richiesta resta `approved` (il worker scade solo i `pending`). Limite noto.
- `emailStatus` «disattivata» conta come riuscito.
- Voce «Approvazioni» visibile se ci sono richieste in attesa per la persona, oppure per un admin con l'API attiva.
- Share con zero destinatari ammessa (solo link).

## Commit

- c94d8c9 feat(api): file_share.proposedByActionId to mark shares proposed by an agent
- c908906 feat(api): approval queue service (propose, approve, reject, list) with tests
- e069c1c feat(api): notify-requests, shares and actions operations
- 9b505e1 feat(ui): /approvazioni, nav badge and Oggi card
- più un commit finale con e2e, CHANGELOG e report.

## Risposta al controller

Vedi la risposta finale della sessione.

## Fix round 1 (review di Task 8)

Problema: `POST /customers` permetteva a un agente di creare un cliente con un'email scelta da lui, che poi passava `isKnownAddress` (bypass della lista dei destinatari delle share) e non dava nessun avviso, perché solo `updateCustomer` impostava `contactChangedByServiceAt`. Stessa radice: un mittente di una email ricevuta (casella sincronizzata) risultava "noto" e può essere piantato da chiunque ci scriva.

Modifiche:
- `src/server/customers.ts`: `createCustomer(db, input, now, { byServiceAccount })`; con `byServiceAccount` e un'email o un telefono imposta `contactChangedByServiceAt = now`. `src/server/api/ops/customers.ts` lo passa sempre. Una persona non lo imposta mai.
- `src/server/api/approvals.ts`: `recipientSource(db, email)` restituisce `customer` (con nome del cliente), `sender` (solo mittente di una email ricevuta) o null; `isKnownAddress` lo usa. Alla proposta lo stato di ogni destinatario di una share è salvato in `payload.recipientSources` (nessuna migrazione: il payload è JSON).
- `src/server/api/approvals-view.ts`: `recipientInfo` (provenienza ricalcolata al momento, più `changed` se il cliente è stato creato/cambiato da un agente negli ultimi 7 giorni) e `senderWarning`.
- `src/components/approvals/action-card.tsx`: ogni destinatario mostra «email del cliente <nome>» o «mittente di un'email ricevuta»; nuovo avviso visibile `approval-sender-warning`; l'avviso sul contatto ora dice «creato o cambiato».
- `src/server/api/dto/actions.ts`: `recipientSources` (solo per le share) e `senderOnlyWarning`, dalla provenienza salvata alla proposta.
- Test: `tests/unit/api-approvals.test.ts` (2 nuovi: cliente creato dall'agente poi share al suo indirizzo con avviso e scadenza dopo 8 giorni; destinatario solo mittente con provenienza nel DTO e nella vista, ricalcolo live), `tests/unit/api-ops-customers.test.ts` (l'asserzione "un nuovo cliente non è una modifica" ora attesta il contrario). Reso deterministico il test delle chiavi del DTO (due richieste con lo stesso `createdAt` non hanno ordine fisso: era instabile).

Comandi e risultati (node 22):
- `npx vitest run tests/unit/api-approvals.test.ts tests/unit/api-ops-customers.test.ts tests/unit/api-customers-service.test.ts`: 69 passati (ripetuto 4 volte su api-approvals: 29/29).
- `npx vitest run` completo: 3683 passati, 4 saltati; `npx tsc --noEmit` pulito; eslint 0 errori.
- Resta noto: all'approvazione `isKnownAddress` ricontrolla ancora solo che l'indirizzo sia noto; la provenienza live è mostrata alla persona che decide.
