import { defineMessages, plural } from "../define.ts";

/** Calendar views: agenda list, month grid, week grid and the event rows and chips. */
export default defineMessages(
  "calendar-grid",
  {
    agenda: {
      today: "Oggi",
      tomorrow: "Domani",
      empty: "Nessun appuntamento",
      emptyRange: "Nessun appuntamento dal {from} al {to}.",
      newAppointment: "Nuovo appuntamento",
      newOn: "Nuovo appuntamento {day}",
    },
    day: {
      today: "{day}, oggi",
      new: "{label}: nuovo appuntamento",
      count: plural({ one: "{label}, {count} appuntamento", other: "{label}, {count} appuntamenti" }),
      allOf: "Tutti gli appuntamenti di {day}",
    },
    chips: {
      more: plural({ one: "+{count} altro", other: "+{count} altri" }),
    },
    week: {
      allDay: "Giorno",
      allDayOn: "Tutto il giorno, {day}",
    },
    event: {
      allDay: "Tutto il giorno",
      until: "fino alle ",
    },
  },
  {
    agenda: {
      today: "Danas",
      tomorrow: "Sutra",
      empty: "Nema termina",
      emptyRange: "Nema termina od {from} do {to}.",
      newAppointment: "Novi termin",
      newOn: "Novi termin, {day}",
    },
    day: {
      today: "{day}, danas",
      new: "{label}: novi termin",
      count: plural({ one: "{label}, {count} termin", few: "{label}, {count} termina", other: "{label}, {count} termina" }),
      allOf: "Svi termini za {day}",
    },
    chips: {
      more: plural({ one: "+{count} više", few: "+{count} više", other: "+{count} više" }),
    },
    week: {
      allDay: "Dan",
      allDayOn: "Cijeli dan, {day}",
    },
    event: {
      allDay: "Cijeli dan",
      until: "do ",
    },
  },
);
