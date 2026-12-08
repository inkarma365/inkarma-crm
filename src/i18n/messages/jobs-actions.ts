import { defineMessages } from "../define.ts";

/** Messages returned by the project server actions (`progetti/[id]/actions.ts`, `edit-actions.ts`). */
const it = {
  invalid: "Richiesta non valida",
  amountInvalid: "Inserisci un importo valido, ad esempio 250,00",
  route: {
    unauthorized: "Non autenticato",
    jobNotFound: "Progetto non trovato",
    quoteNotFound: "Preventivo non trovato",
  },
} as const;

export default defineMessages("jobs-actions", it, {
  invalid: "Neispravan zahtjev",
  amountInvalid: "Unesi ispravan iznos, na primjer 250,00",
  route: {
    unauthorized: "Nisi prijavljen",
    jobNotFound: "Projekt nije pronađen",
    quoteNotFound: "Ponuda nije pronađena",
  },
});
