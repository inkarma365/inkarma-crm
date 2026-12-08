import { EVENT_KIND_LABELS } from "@/domain/calendar";
import { defineMessages } from "../define.ts";

/**
 * What lands in a colleague's calendar apps: the personal ICS feed and the Google Calendar
 * events. The language is the one of the feed's / the link's owner. Event titles are data.
 */
export default defineMessages(
  "notify-calendar",
  {
    /** Names of the appointment kinds (the Italian side is the domain map). */
    kind: { ...EVENT_KIND_LABELS },
    ics: {
      project: "Progetto {code}",
    },
    google: {
      project: "Progetto: {code}",
      projectWithCustomer: "Progetto: {code} · {customer}",
      categories: "Categorie: {list}",
      with: "Con: {list}",
      openCrm: "Apri nel CRM: {url}",
      calendarDescription: "Appuntamenti del CRM inKarma. Le modifiche fatte qui tornano nel CRM.",
    },
  },
  {
    kind: {
      consegna: "Isporuka",
      appuntamento: "Termin",
      scadenza: "Rok",
      promemoria: "Podsjetnik",
    },
    ics: {
      project: "Projekt {code}",
    },
    google: {
      project: "Projekt: {code}",
      projectWithCustomer: "Projekt: {code} · {customer}",
      categories: "Kategorije: {list}",
      with: "S: {list}",
      openCrm: "Otvori u CRM-u: {url}",
      calendarDescription: "Termini iz inKarma CRM-a. Izmjene napravljene ovdje vraćaju se u CRM.",
    },
  },
);
