# Modulo E — Documenti del cliente e «Nuovo cliente» (modello: claude-sonnet-5-5, effort medium)

Segui `docs/domini-servizi/prompts/_comune.md`. Il tuo modulo è DESIGN §4 (righe E) e §5.E; file: DESIGN §6 riga E
(puoi anche modificare `src/components/customer/customer-edit-dialog.tsx` per renderlo riutilizzabile in creazione,
senza cambiarne il comportamento in modifica).

## Obiettivo
Sulla scheda di ogni cliente si caricano preventivi, contratti, offerte, fatture e altri documenti; si possono
scaricare, modificare (metadati) ed eliminare. In `/clienti` si può creare un cliente direttamente (oggi nasce solo
dalla presa in carico di una pratica).
Codice da leggere: `src/server/attachments.ts` (salvataggio con magic bytes: segui lo stesso rigore),
`src/app/api/files/[id]/route.ts` (download con sessione e intestazioni di sicurezza), come vengono caricati gli allegati
delle pratiche (cerca l'uso di `saveAttachment` e del limite di corpo: `src/server/body-limit.ts`, `next.config.ts`
`serverActions.bodySizeLimit`, `src/proxy.ts`), `src/server/customers.ts` (`createCustomer`, `customerInput`),
`src/components/customer/customer-edit-dialog.tsx`, `src/app/(app)/clienti/**`, `scripts/backup.mjs` (verifica che la
cartella `uploads/customers/` finisca nel backup: dovrebbe, segnala se no).

## Server — `src/server/customer-documents.ts`
- Formati: PDF, JPG, PNG, WebP, DOCX, XLSX, PPTX, ODT, ODS, TXT, CSV; max 15 MB. Magic bytes; per i formati zip
  (`PK\x03\x04`) controlla che il contenuto atteso esista (OOXML: voce `[Content_Types].xml` e la cartella `word/`,
  `xl/`, `ppt/`; ODF: voce `mimetype` col tipo giusto) leggendo l'indice centrale dello zip senza dipendenze; TXT/CSV:
  UTF-8 valido senza byte NUL. Il mime salvato è quello verificato, non quello del browser.
- `saveCustomerDocument(db, { customerId, file: { buffer, name, mime }, category, title, docDate, amountCents,
  quoteStatus, notes }, byUserId, now)`: file in `uploads/customers/<customerId>/<uuid>.<ext>` (usa `uploadsDir()`),
  rollback del file se l'insert fallisce; `originalName` ripulito (niente percorsi, caratteri di controllo, max 200).
  `quoteStatus` solo per preventivo/offerta (default «bozza»), `amountCents` per preventivo/offerta/fattura.
- `updateCustomerDocument` (solo metadati), `deleteCustomerDocument` (riga + file), `listCustomerDocuments(db,
  customerId)` (data documento desc, poi caricamento desc), `readCustomerDocument(db, id)` (percorso assoluto
  verificato dentro la cartella uploads).
- Caricamento: scegli tra server action (allineato a come il CRM carica gli allegati delle pratiche e al limite di
  9 MB delle action: se il limite non basta per 15 MB usa una route POST multipart `src/app/api/customer-documents/route.ts`
  con controllo di sessione e limite di corpo esplicito) e documenta la scelta.
- Download: `GET /api/customer-documents/[id]` con sessione, `inline` per PDF e immagini, `attachment` per il resto,
  `filename*=UTF-8''<nome originale>`, `nosniff`, CSP `sandbox`, `Cache-Control: private, no-store` (i metadati e il
  file possono cambiare/essere eliminati).

## Interfaccia
- `src/components/customer/documents-card.tsx` (`CustomerDocumentsCard`): riquadro «Documenti» con elenco (icona per
  tipo, titolo, categoria badge, data, importo, stato del preventivo con colore: bozza grigio, inviato blu, accettato
  verde, rifiutato rosso), «Apri/Scarica», menu Modifica / Elimina (conferma). Filtro rapido per categoria se > 8
  documenti. Totale dei preventivi accettati se ce ne sono.
- Finestra «Carica documento» (`src/components/customer/document-*.tsx`): file (trascina o scegli; su mobile anche la
  fotocamera per le immagini), categoria, titolo (proposto dal nome file senza estensione), data (oggi), importo e
  stato per preventivi/offerte/fatture, note; avanzamento e errori chiari («Formato non supportato…», «File troppo
  grande: massimo 15 MB»).
- `/clienti`: pulsante «Nuovo cliente» che apre lo stesso form di «Modifica cliente» in modalità creazione (privato o
  azienda, almeno telefono o email, indirizzo), server action `createCustomerAction` in
  `src/app/(app)/clienti/actions.ts` (`requireUser`, `customerFormInput` + `createCustomer`), poi navigazione alla
  scheda del nuovo cliente. Messaggi di errore per campo come in modifica.

## Test (vitest)
`tests/unit/customer-documents.test.ts`: ogni formato accettato con buffer minimi validi (costruisci zip minimi in
memoria per DOCX/XLSX/ODT), formati falsi rifiutati (zip qualunque spacciato per DOCX, PDF con estensione sbagliata,
TXT con NUL), limite di dimensione, nome originale ripulito, percorso fuori cartella rifiutato, delete che cancella il
file, update dei soli metadati; `createCustomerAction`/validazione del nuovo cliente se testabile senza sessione
(altrimenti testa la funzione server).
