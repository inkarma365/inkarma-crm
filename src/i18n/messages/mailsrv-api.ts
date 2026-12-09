import { defineMessages } from "@/i18n/define";

export default defineMessages("mailsrv-api", {
  unauthenticated: "Non autenticato",
  invalidRequest: "Richiesta non valida",
  tooLarge: "File troppo grande: gli allegati arrivano al massimo a {mb} MB",
  incomplete: "Caricamento non riuscito: il file non è arrivato per intero. Riprova.",
  forbiddenOrigin: "Richiesta non consentita da questo sito",
  expired: "Sessione scaduta: accedi di nuovo",
  reload: "Richiesta non valida: ricarica la pagina e riprova",
  draftFailed: "La bozza non è riuscita: riprova",
  invalidView: "Vista non valida",
}, {
  unauthenticated: "Prijava je potrebna",
  invalidRequest: "Nevaljan zahtjev",
  tooLarge: "Datoteka je prevelika: privitci mogu imati najviše {mb} MB",
  incomplete: "Prijenos nije uspio: datoteka nije potpuno zaprimljena. Pokušaj ponovno.",
  forbiddenOrigin: "Zahtjev s ove stranice nije dopušten",
  expired: "Sesija je istekla: ponovno se prijavi",
  reload: "Nevaljan zahtjev: ponovno učitaj stranicu i pokušaj ponovno",
  draftFailed: "Izrada skice nije uspjela: pokušaj ponovno",
  invalidView: "Nevaljan prikaz",
});
