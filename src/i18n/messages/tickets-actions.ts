import { defineMessages } from "../define.ts";

/** Messages of the support desk server actions: the ones written here, shown as they are. */
const it = {
  notFound: "Richiesta non trovata",
  unconfirmed: "In attesa di conferma del cliente",
  codeMissing: "Scrivi il codice della richiesta (es. T-1004)",
  codeUnknown: "Non trovo quella richiesta",
  replyEmpty: "Scrivi il testo della risposta",
} as const;

export default defineMessages("tickets-actions", it, {
  notFound: "Zahtjev nije pronađen",
  unconfirmed: "Čeka se potvrda klijenta",
  codeMissing: "Upiši šifru zahtjeva (npr. T-1004)",
  codeUnknown: "Ne nalazim taj zahtjev",
  replyEmpty: "Napiši tekst odgovora",
});
