import { defineMessages, plural } from "../define.ts";

/** "Note": the personal text notes of each account (page, editor, hover preview, errors). */
export default defineMessages(
  "notes",
  {
    page: {
      metaTitle: "Note",
      title: "Note",
      description: "Le tue note personali: le vedi solo tu. Passa il mouse su una nota per vederla tutta e copiarla.",
      new: "Nuova nota",
      count: plural({ one: "{count} nota", other: "{count} note" }),
    },
    search: {
      label: "Cerca nelle note",
      placeholder: "Cerca nelle note…",
      noMatch: "Nessuna nota corrisponde a «{term}».",
    },
    empty: {
      title: "Nessuna nota",
      text: "Scrivi qui testi da tenere a portata di mano: crea la prima con «Nuova nota».",
    },
    card: {
      emptyBody: "Nota vuota",
      updated: "Modificata il {date} alle {time}",
      open: "Apri la nota «{name}»",
      preview: "Anteprima",
    },
    form: {
      newTitle: "Nuova nota",
      editTitle: "Modifica nota",
      description: "Dai un nome alla nota e scrivi il testo.",
      name: "Nome",
      namePlaceholder: "Es. Testo di benvenuto per i clienti",
      body: "Testo",
      bodyPlaceholder: "Scrivi qui la nota…",
      saved: "Nota salvata",
    },
    copy: {
      done: "Nota copiata",
      failed: "Copia non riuscita: seleziona il testo e copialo a mano.",
    },
    delete: {
      title: "Eliminare la nota «{name}»?",
      text: "La nota verrà eliminata per sempre.",
      confirm: "Elimina nota",
      done: "Nota eliminata",
    },
    errors: {
      badRequest: "Richiesta non valida.",
      nameEmpty: "Dai un nome alla nota.",
      nameTooLong: "Il nome può avere al massimo {max} caratteri.",
      bodyTooLong: "La nota può avere al massimo {max} caratteri.",
      notFound: "Nota non trovata: forse è stata eliminata.",
      tooMany: "Hai raggiunto il limite di {max} note: eliminane qualcuna prima di crearne altre.",
    },
  },
  {
    page: {
      metaTitle: "Bilješke",
      title: "Bilješke",
      description: "Tvoje osobne bilješke: vidiš ih samo ti. Prijeđi mišem preko bilješke da je vidiš cijelu i kopiraš.",
      new: "Nova bilješka",
      count: plural({ one: "{count} bilješka", few: "{count} bilješke", other: "{count} bilješki" }),
    },
    search: {
      label: "Pretraži bilješke",
      placeholder: "Pretraži bilješke…",
      noMatch: "Nijedna bilješka ne odgovara pojmu „{term}“.",
    },
    empty: {
      title: "Nema bilješki",
      text: "Ovdje zapiši tekstove koje želiš imati pri ruci: prvu stvori gumbom „Nova bilješka“.",
    },
    card: {
      emptyBody: "Prazna bilješka",
      updated: "Izmijenjeno {date} u {time}",
      open: "Otvori bilješku „{name}“",
      preview: "Pregled",
    },
    form: {
      newTitle: "Nova bilješka",
      editTitle: "Uredi bilješku",
      description: "Daj bilješci naziv i upiši tekst.",
      name: "Naziv",
      namePlaceholder: "Npr. Tekst dobrodošlice za klijente",
      body: "Tekst",
      bodyPlaceholder: "Ovdje upiši bilješku…",
      saved: "Bilješka spremljena",
    },
    copy: {
      done: "Bilješka kopirana",
      failed: "Kopiranje nije uspjelo: označi tekst i kopiraj ga ručno.",
    },
    delete: {
      title: "Izbrisati bilješku „{name}“?",
      text: "Bilješka će biti trajno izbrisana.",
      confirm: "Izbriši bilješku",
      done: "Bilješka izbrisana",
    },
    errors: {
      badRequest: "Neispravan zahtjev.",
      nameEmpty: "Daj bilješci naziv.",
      nameTooLong: "Naziv može imati najviše {max} znakova.",
      bodyTooLong: "Bilješka može imati najviše {max} znakova.",
      notFound: "Bilješka nije pronađena: možda je izbrisana.",
      tooMany: "Dosegnuto je ograničenje od {max} bilješki: izbriši neke prije stvaranja novih.",
    },
  },
);
