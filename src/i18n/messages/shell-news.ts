import { defineMessages } from "../define.ts";

/** "Novità": the release window shown after a login and the Novità page. The release texts come from src/i18n/news-hr.ts. */
export default defineMessages(
  "shell-news",
  {
    dialog: {
      title: "Novità nel CRM",
      description: "Ecco cosa è cambiato dall’ultima volta.",
      list: "Elenco delle novità",
      all: "Tutte le novità",
      gotIt: "Ho capito",
    },
    page: {
      metaTitle: "Novità · inKarma CRM",
      title: "Novità",
      description: "Cosa è cambiato nel CRM, in parole semplici.",
    },
    errors: {
      badRequest: "Richiesta non valida",
    },
  },
  {
    dialog: {
      title: "Novosti u CRM-u",
      description: "Evo što se promijenilo od zadnjeg puta.",
      list: "Popis novosti",
      all: "Sve novosti",
      gotIt: "Razumijem",
    },
    page: {
      metaTitle: "Novosti · inKarma CRM",
      title: "Novosti",
      description: "Što se promijenilo u CRM-u, jednostavnim riječima.",
    },
    errors: {
      badRequest: "Neispravan zahtjev",
    },
  },
);
