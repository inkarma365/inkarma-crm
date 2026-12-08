import { defineMessages } from "../define.ts";

/** Messages of the support desk route handlers (JSON `error` read by the screens). */
const it = {
  unauthenticated: "Non autenticato",
  fileNotFound: "File non trovato",
  noAccess: "Non hai accesso all'assistenza",
  failed: "Operazione non riuscita. Riprova tra poco.",
} as const;

export default defineMessages("tickets-api", it, {
  unauthenticated: "Potrebna je prijava",
  fileNotFound: "Datoteka nije pronađena",
  noAccess: "Nemaš pristup podršci",
  failed: "Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka.",
});
