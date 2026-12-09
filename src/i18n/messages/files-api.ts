// Namespace files-api: JSON error messages of the file route handlers (/api/drive/**, /api/files/**).
// Computed on the server with the signed-in user's language.
import { defineMessages } from "../define.ts";

const it = {
  auth: "Non autenticato",
  notConfigured: "Non configurato",
  folderDownload: "È una cartella: scaricala come ZIP",
  nameMissing: "Nome del file mancante",
  sizeInvalid: "Dimensione non valida",
  badRequest: "Richiesta non valida",
  pieceIndex: "Numero del pezzo non valido",
  pieceSize: "Il pezzo ha una dimensione diversa dal previsto",
  nothingSelected: "Nessun elemento selezionato",
  tooMany: "Troppi elementi selezionati",
  sameSite: "Richiesta non consentita da questo sito",
  missing: "«{name}» non esiste più",
  fileNotFound: "File non trovato",
} as const;

export default defineMessages("files-api", it, {
  auth: "Nisi prijavljen",
  notConfigured: "Nije postavljeno",
  folderDownload: "Ovo je mapa: preuzmi je kao ZIP",
  nameMissing: "Nedostaje naziv datoteke",
  sizeInvalid: "Veličina nije ispravna",
  badRequest: "Zahtjev nije ispravan",
  pieceIndex: "Broj dijela nije ispravan",
  pieceSize: "Dio nema veličinu koja je očekivana",
  nothingSelected: "Nijedna stavka nije odabrana",
  tooMany: "Odabrano je previše stavki",
  sameSite: "Zahtjev nije dopušten s ove stranice",
  missing: "«{name}» više ne postoji",
  fileNotFound: "Datoteka nije pronađena",
});
