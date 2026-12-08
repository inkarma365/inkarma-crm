import { defineMessages, plural } from "../define.ts";

/** Renewals page (/rinnovi): what expires and how much comes in. */
export default defineMessages(
  "calendar-renewals",
  {
    pageTitle: "Rinnovi · inKarma CRM",
    heading: "Rinnovi",
    description: "Servizi e domini che scadono, su tutti i clienti. Gli importi sono IVA esclusa.",
    period: "Periodo",
    items: plural({ one: "{count} voce", other: "{count} voci" }),
    range: {
      days: "{count} giorni",
      year: "1 anno",
    },
    kpi: {
      recurring: "Ricavi ricorrenti l'anno",
      recurringHint: "Servizi attivi e domini gestiti",
      due: "In scadenza nei prossimi {days} giorni",
      withoutEmail: "Clienti senza email",
      withoutEmailHint: "Il promemoria non può partire",
      allReachable: "Tutti raggiungibili",
    },
    flag: {
      reminderOff: "Promemoria disattivato",
      noEmail: "Cliente senza email",
      sent: "Promemoria inviato il {date}",
      failed: "Promemoria non partito",
    },
    row: {
      noAmount: "Importo non indicato",
      overdue: plural({ one: "scaduto da {count} giorno", other: "scaduto da {count} giorni" }),
    },
    overdue: "Scaduti",
    empty: {
      title: "Nessun rinnovo in vista",
      text: "Nei prossimi {days} giorni non scade nulla. I servizi si aggiungono dalla scheda del cliente, i domini dalla pagina Domini.",
    },
  },
  {
    pageTitle: "Obnove · inKarma CRM",
    heading: "Obnove",
    description: "Usluge i domene koje istječu, za sve klijente. Iznosi su bez PDV-a.",
    period: "Razdoblje",
    items: plural({ one: "{count} stavka", few: "{count} stavke", other: "{count} stavki" }),
    range: {
      days: "{count} dana",
      year: "1 godina",
    },
    kpi: {
      recurring: "Godišnji ponavljajući prihodi",
      recurringHint: "Aktivne usluge i upravljane domene",
      due: "Istječe u sljedećih {days} dana",
      withoutEmail: "Klijenti bez e-maila",
      withoutEmailHint: "Podsjetnik se ne može poslati",
      allReachable: "Svi su dostupni",
    },
    flag: {
      reminderOff: "Podsjetnik isključen",
      noEmail: "Klijent bez e-maila",
      sent: "Podsjetnik poslan {date}",
      failed: "Podsjetnik nije poslan",
    },
    row: {
      noAmount: "Iznos nije naveden",
      overdue: plural({ one: "istekao prije {count} dan", few: "istekao prije {count} dana", other: "istekao prije {count} dana" }),
    },
    overdue: "Istekle",
    empty: {
      title: "Nema obnova u vidokrugu",
      text: "U sljedećih {days} dana ništa ne istječe. Usluge se dodaju s kartice klijenta, a domene sa stranice Domene.",
    },
  },
);
