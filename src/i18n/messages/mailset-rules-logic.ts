/** Texts built by the pure helpers of the mail settings: rule sentences, «Applica ora», costs. */
import { defineMessages, plural } from "../define.ts";

export default defineMessages(
  "mailset-rules-logic",
  {
    field: {
      fromAddress: "Mittente esatto",
      fromContains: "Il mittente contiene",
      fromDomain: "Il dominio del mittente è",
      toContains: "Il destinatario contiene",
      subjectContains: "L'oggetto contiene",
      listId: "La lista (List-Id) è",
      category: "La categoria è",
    },
    clause: {
      fromAddress: "il mittente è «{value}»",
      fromContains: "il mittente contiene «{value}»",
      fromDomain: "il dominio del mittente è «{value}»",
      toContains: "il destinatario contiene «{value}»",
      subjectContains: "l'oggetto contiene «{value}»",
      listId: "la lista è «{value}»",
      category: "la categoria è {value}",
    },
    example: {
      fromContains: "fattur",
      subjectContains: "preventivo",
    },
    sentence: {
      full: "Quando {conditions}, allora {actions}.",
      and: "{first} e {next}",
      move: "sposta in {folder}",
      moveGone: "sposta in una cartella che non esiste più",
      markRead: "segna come letta",
      category: "categoria {category}",
      priority: "importanza {priority}",
      skipAi: "non far leggere all'assistente",
      noAutoDraft: "nessuna bozza automatica",
      notify: "avvisa con una notifica",
    },
    apply: {
      none: "Nessuna email in arrivo corrisponde",
      matched: plural({
        one: "{count} email corrisponde",
        other: "{count} email corrispondono",
      }),
      moved: plural({
        one: "{count} spostata",
        other: "{count} spostate",
      }),
      markedRead: plural({
        one: "{count} segnata come letta",
        other: "{count} segnate come lette",
      }),
      updated: plural({
        one: "{count} aggiornata",
        other: "{count} aggiornate",
      }),
      failed: plural({
        one: "{count} non riuscita",
        other: "{count} non riuscite",
      }),
      nothing: "niente da cambiare",
      result: "{matched}: {done}",
    },
    number: {
      contextUnknown: "contesto non indicato",
      contextMillions: "{value} M token",
      contextThousands: "{value} mila token",
      priceUnknown: "prezzo non indicato",
      price: "{input} $ in · {output} $ out, per milione di token",
      cents: "{value} cent",
    },
  },
  {
    field: {
      fromAddress: "Točan pošiljatelj",
      fromContains: "Pošiljatelj sadrži",
      fromDomain: "Domena pošiljatelja je",
      toContains: "Primatelj sadrži",
      subjectContains: "Predmet sadrži",
      listId: "Lista (List-Id) je",
      category: "Kategorija je",
    },
    clause: {
      fromAddress: "pošiljatelj je „{value}“",
      fromContains: "pošiljatelj sadrži „{value}“",
      fromDomain: "domena pošiljatelja je „{value}“",
      toContains: "primatelj sadrži „{value}“",
      subjectContains: "predmet sadrži „{value}“",
      listId: "lista je „{value}“",
      category: "kategorija je {value}",
    },
    example: {
      fromContains: "račun",
      subjectContains: "ponuda",
    },
    sentence: {
      full: "Kada vrijedi: {conditions}, tada: {actions}.",
      and: "{first} i {next}",
      move: "premjesti u mapu {folder}",
      moveGone: "premjesti u mapu koja više ne postoji",
      markRead: "označi kao pročitano",
      category: "kategorija {category}",
      priority: "prioritet {priority}",
      skipAi: "ne daj asistentu na čitanje",
      noAutoDraft: "bez automatske skice",
      notify: "pošalji obavijest",
    },
    apply: {
      none: "Nijedan pristigli e-mail ne odgovara",
      matched: plural({
        one: "{count} e-mail odgovara",
        few: "{count} e-maila odgovaraju",
        other: "{count} e-mailova odgovara",
      }),
      moved: plural({
        one: "{count} premješten",
        few: "{count} premještena",
        other: "{count} premještenih",
      }),
      markedRead: plural({
        one: "{count} označen kao pročitan",
        few: "{count} označena kao pročitana",
        other: "{count} označenih kao pročitano",
      }),
      updated: plural({
        one: "{count} ažuriran",
        few: "{count} ažurirana",
        other: "{count} ažuriranih",
      }),
      failed: plural({
        one: "{count} neuspješan",
        few: "{count} neuspješna",
        other: "{count} neuspješnih",
      }),
      nothing: "nema promjena",
      result: "{matched} – {done}",
    },
    number: {
      contextUnknown: "kontekst nije naveden",
      contextMillions: "{value} mil. tokena",
      contextThousands: "{value} tis. tokena",
      priceUnknown: "cijena nije navedena",
      price: "{input} $ ulaz · {output} $ izlaz, na milijun tokena",
      cents: "{value} centa",
    },
  },
);
