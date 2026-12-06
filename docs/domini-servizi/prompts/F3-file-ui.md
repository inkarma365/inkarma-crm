# Modulo F3 — Interfaccia «File e trasferimenti» (modello: claude-sonnet-5-5)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è `docs/domini-servizi/DESIGN-FILE.md` §1 e §6; file:
DESIGN.md §6 riga F3. Programmi contro i contratti: `src/server/files/types.ts`, lo stub `storage.ts` (F1), le route
`/api/drive/**` descritte in DESIGN-FILE §4 (F1) e lo stub `shares.ts` (F2). Le implementazioni arrivano in parallelo:
non modificarle; se il contratto non basta, proponi l'aggiunta nel resoconto.

## Obiettivo
Un'interfaccia semplice come Dropbox/WeTransfer, in italiano, perfetta su telefono e desktop, per:
sfogliare i due archivi, caricare (anche file grandi), organizzare, scaricare, condividere con link/email e
mandare trasferimenti a scadenza; vedere chi ha scaricato.

## Codice da leggere
Layout e pagine dell'app (`src/app/(app)/**`, in particolare `clienti`, `calendario`, `impostazioni`), componenti
`src/components/ui/**`, `src/components/shell/page-header.tsx`, dialog con form ed errori
(`src/components/customer/customer-edit-dialog.tsx`), selettore cliente della presa in carico (`src/components/intake/**`),
`src/components/shell/unsaved-guard.tsx` (avviso se si esce durante un caricamento), toasts `sonner`, `src/lib/format.ts`.

## Da fare (DESIGN-FILE §6)
- Pagine `/file`, `/file/trasferimento`, `/file/condivisioni`, `/file/condivisioni/[id]` (server component per i dati
  iniziali; componenti client in `src/components/files/` per interazione). `searchParams` e `params` sono Promise in
  Next 16: leggi la guida in `node_modules/next/dist/docs/`.
- Uploader client (`src/components/files/uploader.ts(x)`): coda, pezzi da 8 MB (`Blob.slice`), al massimo 3 pezzi in
  parallelo per file e 2 file alla volta, ritenta un pezzo fallito fino a 3 volte con attesa crescente, annulla
  (DELETE della sessione), velocità e tempo residuo, blocco della navigazione con `unsaved-guard` durante il
  caricamento. Il protocollo è quello di DESIGN-FILE §4.
- Download multipli: link a `/api/drive/zip?...` (navigazione diretta, niente fetch in memoria).
- Formattazione dimensioni in italiano (`1,2 MB`), date relative per le modifiche recenti.
- Stati vuoti, di caricamento (skeleton), di errore («Hetzner non raggiungibile: riprova più tardi», «Archivio non
  configurato: chiedi all'amministratore»), accessibilità (tabella con intestazioni, azioni con `aria-label`,
  focus gestito nei dialog, annunci `aria-live` per l'avanzamento).
- Server actions in `src/app/(app)/file/actions.ts` per: nuova cartella, rinomina, sposta, elimina, crea condivisione,
  crea trasferimento (dopo il caricamento), revoca, prolunga, reinvia, aggiungi destinatari, elimina condivisione,
  rivela link. Validazione dell'input non fidato, `requireUser`, `revalidatePath`, errori `UserError` mostrati come toast.

## Test
Logica pura dell'uploader (suddivisione in pezzi, ritentativi, calcolo avanzamento) e dei formattatori in
`tests/unit/files-ui-*.test.ts`. Niente e2e (li fa l'orchestratore).
