# Report F — scrittura e approvazione

## Stato

- `npx vitest run`: 2130 passati, 3 saltati.
- `tsc --noEmit` ed `eslint`: puliti sui file di F.
- **Nulla è stato provato in un browser** (niente `next dev` né Playwright, come da istruzioni).
  I test coprono la logica senza React (`DraftSession`, parser dello stream, formati, scrivania,
  finestre, destinatari); pannello, dock, scrivania, badge e scheda in Oggi non hanno test.

## File

- `src/components/mail/compose/`
  - logica: `session.ts`, `stream.ts`, `format.ts`, `recipients.ts`, `desk-logic.ts`,
    `dock-logic.ts`, `dock-store.ts`, `types.ts`, `context.ts` (solo server), `api.ts`
  - interfaccia: `draft-editor.tsx`, `approval-strip.tsx`, `generation-panel.tsx`,
    `recipients-field.tsx`, `extras.tsx` (da verificare, allegati), `use-draft-session.tsx`,
    `composer.tsx`, `draft-panel.tsx`, `compose-dock.tsx`
- `src/app/(app)/posta/compose-actions.ts`, `approvare/**`, `scrivi/**`
- `src/components/shell/`: voce «Posta» in `nav-items.ts`, badge in `mail-badge.tsx` (nuovo),
  `app-sidebar.tsx`, `bottom-nav.tsx` (ora 5 voci più il «+», che resta al centro)
- `src/components/today/mail-card.tsx` (nuovo) e due righe in `src/app/(app)/page.tsx`
- `tests/unit/mail-compose-ui-logic.test.ts`, `mail-compose-ui-session.test.ts`

## Interfacce usate dagli altri

- `<DraftPanel messageId accountId threadId draftId? />`
- `openCompose({ kind, accountId?, replyToMessageId?, draftId? })`, `ComposeRequest`,
  `<ComposeDockHost />`
- `focusAssistant` di E funziona così com'è: il campo delle indicazioni ha `data-mail-instructions`
  e il pulsante inizia con «Prepara risposta». Con una bozza già presente e le indicazioni chiuse,
  `i` porta il cursore nel testo della bozza.
- Eventi sulla finestra: ascolto `mail:counts` `{ badge }` (di E); emetto `mail:drafts` quando una
  bozza nasce, è approvata, inviata o scartata; `mail:compose` è quello di `openCompose`.

## La regola sull'invio

Si invia solo con `approveDraft` («Approva e invia», Ctrl/⌘+Invio, «Invia più tardi») o
`retrySend` («Riprova», che ripristina un'approvazione già data). Prima di approvare, le modifiche
vengono salvate; se il salvataggio fallisce, non si approva. Salvataggi, allegati e approvazione
passano da un'unica coda, in ordine.

## Decisioni

- Le spunte «verificato» restano nel browser (per scheda): D non le salva. Dopo un ricaricamento
  vanno rimesse.
- Uscendo da una bozza con modifiche non salvate, queste vengono salvate all'uscita. La finestra di
  `UnsavedGuard` compare solo se il salvataggio è impossibile (errore o conflitto); chiudendo o
  ricaricando la scheda avvisa il browser.
- La finestra di scrittura non si ridimensiona liberamente: ha il pulsante «Ingrandisci».
- Una bozza aperta in una finestra non è modificabile anche sotto l'email («Questa bozza è aperta
  nella finestra di scrittura»).
- Una bozza creata dal composer e mai toccata viene scartata quando si chiude.
- Scrivania: dopo l'approvazione passa alla successiva; quella approvata resta in alto con il conto
  alla rovescia e «Annulla».
- «Vedi in Inviata» apre la cartella Inviata della casella (`/posta/casella/<casella>/<cartella>`);
  «Apri nella posta» usa `/posta?m=<messaggio>`.

## Cosa ho assunto su D e C

- La generazione è una POST letta a stream; il testo finale è quello di `done`, e la bozza viene
  poi riletta.
- `editedByUser` e `costUsd` arrivano da `DraftView`; upload e rimozione allegati restituiscono la
  nuova `version`.
- `draft.error` è già una frase in italiano mostrabile.

## Mancanze (da decidere)

1. **Le bozze non in attesa di approvazione non compaiono in nessun elenco.** Riguarda: email nuove
   salvate, invii programmati di email nuove e invii annullati (tornano `bozza`). Le risposte si
   ritrovano sotto la conversazione; un'email **nuova** no, quindi un invio programmato di
   un'email nuova non si può più annullare dopo aver chiuso la finestra (salvo l'avviso nei primi
   60 secondi e «Riapri» sul messaggio «Bozza salvata»). Propongo una vista «Bozze e programmate»
   basata su `listDrafts(db, user)`, con link a `/posta/scrivi?bozza=<id>` o `openCompose`.
2. Fuori da `/posta` il badge si legge al caricamento della pagina e dopo le azioni sulle bozze,
   non quando arriva nuova posta.

## Da provare in browser

- Finestra di scrittura a 1280 px accanto al lettore; due finestre aperte.
- Barra in basso a 360 px con le sei colonne.
- Scrivania: `j`, `k`, `e`, `r`, `Canc`, Ctrl+Invio, senza che partano le scorciatoie di E.
- Pannello sotto l'email: prima generazione, «Interrompi», revisione rapida, annulla invio.
- Menu laterale ridotto a icone (il badge diventa un punto).

## Modifiche richieste in file non miei

Nessuna.
