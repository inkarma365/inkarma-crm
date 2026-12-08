import { defineMessages } from "../define.ts";

/** The conversation of a support request: messages, attachments, the status of a reply and the log. */
const it = {
  attachments: "Allegati",
  section: "Conversazione",
  history: {
    hide: "Nascondi cronologia",
    show: "Mostra cronologia ({count})",
  },
  author: {
    note: "Nota interna",
    reply: "Risposta",
    email: "Email del cliente",
    portal: "Dal portale",
    foreign: "Da un indirizzo diverso dal richiedente",
  },
  reply: {
    sendingIn: "Invio tra {seconds} s",
    sending: "Invio in corso",
    cancel: "Annulla",
    cancelled: "Invio annullato: la risposta è tornata tra le bozze",
    failed: "Invio non riuscito",
    failedWith: "Invio non riuscito: {error}",
    retry: "Riprova",
    retried: "Invio ripianificato",
    sent: "Inviata",
    sentOn: "Inviata il {when}",
  },
} as const;

export default defineMessages("tickets-conversation", it, {
  attachments: "Privitci",
  section: "Razgovor",
  history: {
    hide: "Sakrij povijest",
    show: "Prikaži povijest ({count})",
  },
  author: {
    note: "Interna bilješka",
    reply: "Odgovor",
    email: "E-mail klijenta",
    portal: "S portala",
    foreign: "S adrese različite od podnositelja",
  },
  reply: {
    sendingIn: "Slanje za {seconds} s",
    sending: "Slanje u tijeku",
    cancel: "Odustani",
    cancelled: "Slanje otkazano: odgovor je vraćen među skice",
    failed: "Slanje nije uspjelo",
    failedWith: "Slanje nije uspjelo: {error}",
    retry: "Pokušaj ponovno",
    retried: "Slanje ponovno zakazano",
    sent: "Poslano",
    sentOn: "Poslano {when}",
  },
});
