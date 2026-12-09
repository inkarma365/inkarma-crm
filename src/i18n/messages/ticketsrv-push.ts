import { defineMessages } from "../define.ts";

/** Push notifications of the support desk, sent to the team in each person's language. */
const it = {
  new: "Nuova richiesta {code}",
  message: "Nuovo messaggio su {code}",
  urgent: "Richiesta urgente {code}",
  slaRisk: "Scadenza vicina: {code}",
  slaLate: "Scadenza superata: {code}",
  assigned: "{code} è stata assegnata a te",
  loadTitle: "Troppe richieste di assistenza",
  loadBody: "Il modulo pubblico ha ricevuto più di 100 richieste nell'ultima ora ed è stato chiuso per qualche minuto.",
} as const;

export default defineMessages("ticketsrv-push", it, {
  new: "Novi zahtjev {code}",
  message: "Nova poruka: {code}",
  urgent: "Hitan zahtjev {code}",
  slaRisk: "Rok uskoro ističe: {code}",
  slaLate: "Rok je prekoračen: {code}",
  assigned: "Dodijeljen ti je zahtjev {code}",
  loadTitle: "Previše zahtjeva za podršku",
  loadBody: "Javni obrazac primio je više od 100 zahtjeva u posljednjih sat vremena i zatvoren je na nekoliko minuta.",
});
