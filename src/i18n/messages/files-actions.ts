// Namespace files-actions: validation and business messages of the file server actions
// (src/app/(app)/file/actions.ts). They are computed with the viewer's locale on the server.
import { defineMessages } from "../define.ts";

const it = {
  storage: {
    invalid: "Archivio non valido",
  },
  name: {
    required: "Scrivi un nome",
    tooLong: "Il nome è troppo lungo",
  },
  items: {
    required: "Seleziona almeno un elemento",
    max: "Massimo {max} elementi alla volta",
    root: "La cartella principale non si può modificare",
  },
  title: {
    required: "Scrivi un titolo",
    tooLong: "Il titolo è troppo lungo (massimo 200 caratteri)",
  },
  message: {
    tooLong: "Il messaggio è troppo lungo (massimo 2000 caratteri)",
  },
  password: {
    tooLong: "La password può avere al massimo 128 caratteri",
    tooShort: "La password deve avere almeno 6 caratteri",
  },
  recipients: {
    invalid: "«{address}» non è un indirizzo email valido",
    tooMany: "Puoi inviare a massimo {max} destinatari",
    empty: "Scrivi almeno un indirizzo email",
  },
  customer: {
    notFound: "Cliente non trovato",
  },
  transfer: {
    invalidFolder: "Cartella del trasferimento non valida",
  },
} as const;

export default defineMessages("files-actions", it, {
  storage: {
    invalid: "Pohrana nije ispravna",
  },
  name: {
    required: "Upiši naziv",
    tooLong: "Naziv je predugačak",
  },
  items: {
    required: "Odaberi barem jednu stavku",
    max: "Najviše {max} stavki odjednom",
    root: "Glavna mapa se ne može mijenjati",
  },
  title: {
    required: "Upiši naslov",
    tooLong: "Naslov je predug (najviše 200 znakova)",
  },
  message: {
    tooLong: "Poruka je predugačka (najviše 2000 znakova)",
  },
  password: {
    tooLong: "Lozinka može imati najviše 128 znakova",
    tooShort: "Lozinka mora imati najmanje 6 znakova",
  },
  recipients: {
    invalid: "«{address}» nije valjana e-mail adresa",
    tooMany: "Možeš poslati najviše {max} primatelja",
    empty: "Upiši barem jednu e-mail adresu",
  },
  customer: {
    notFound: "Klijent nije pronađen",
  },
  transfer: {
    invalidFolder: "Mapa prijenosa nije ispravna",
  },
});
