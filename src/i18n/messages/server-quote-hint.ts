import { defineMessages, plural } from "../define";

export default defineMessages(
  "server-quote-hint",
  {
    expired: "Preventivo scaduto il {date} senza risposta",
    notOpened: "Preventivo non ancora aperto · inviato {ago}",
    noAnswer: "Aperto {ago}, nessuna risposta: un richiamo?",
    today: "oggi",
    yesterday: "ieri",
    daysAgo: plural({ one: "{count} giorni fa", other: "{count} giorni fa" }),
  },
  {
    expired: "Ponuda je istekla {date} bez odgovora",
    notOpened: "Ponuda još nije otvorena · poslana {ago}",
    noAnswer: "Otvorena {ago}, bez odgovora: nazvati?",
    today: "danas",
    yesterday: "jučer",
    daysAgo: plural({ one: "prije {count} dan", few: "prije {count} dana", other: "prije {count} dana" }),
  },
);
