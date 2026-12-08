import { defineMessages } from "../define.ts";

export default defineMessages("server-api", {
  unauthenticated: "Non autenticato",
  invalidRequest: "Richiesta non valida",
  unsupported: "Formato non supportato",
  tooLarge: "Richiesta troppo grande",
  invalidSubscription: "Iscrizione alle notifiche non valida",
  placesUnavailable: "Ricerca indirizzi non disponibile. Inseriscilo a mano.",
  placesRate: "Troppe ricerche ravvicinate. Attendi qualche secondo.",
  pdfFailed: "Generazione del PDF non riuscita",
  originRefused: "Origine non consentita",
  textTooLong: "Testo troppo lungo",
  invalidData: "Dati non validi",
}, {
  unauthenticated: "Nisi prijavljen",
  invalidRequest: "Nevaljan zahtjev",
  unsupported: "Format nije podržan",
  tooLarge: "Zahtjev je prevelik",
  invalidSubscription: "Nevaljana pretplata na obavijesti",
  placesUnavailable: "Pretraživanje adresa nije dostupno. Unesi adresu ručno.",
  placesRate: "Previše uzastopnih pretraživanja. Pričekaj nekoliko sekundi.",
  pdfFailed: "Izrada PDF-a nije uspjela",
  originRefused: "Izvor zahtjeva nije dopušten",
  textTooLong: "Tekst je predugačak",
  invalidData: "Podaci nisu valjani",
});
