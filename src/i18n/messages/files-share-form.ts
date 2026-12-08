// Namespace files-share-form: the fields shared by "Condividi" and "Nuovo trasferimento" (title,
// expiry, password, recipients, message, customer, notifications), their validation messages,
// the expiry choices and the screen that shows the link just created.
import { defineMessages, plural } from "../define.ts";

const it = {
  title: {
    label: "Titolo",
    required: "Scrivi un titolo",
    tooLong: "Il titolo è troppo lungo (massimo 200 caratteri)",
  },
  expiry: {
    label: "Scadenza",
    newLabel: "Nuova scadenza",
    dateLabel: "Data di scadenza",
    until: "Disponibile fino al {date}",
    never: "Il link non scade mai: puoi revocarlo quando vuoi.",
    chooseExpiry: "Scegli una scadenza",
    invalid: "Scadenza non valida",
    chooseDate: "Scegli la data di scadenza",
    future: "La scadenza deve essere una data futura",
    tenYears: "Scegli una scadenza entro 10 anni",
    presets: {
      "1g": "1 giorno",
      "3g": "3 giorni",
      "7g": "7 giorni",
      "14g": "14 giorni",
      "30g": "30 giorni",
      "3m": "3 mesi",
      data: "Data a scelta",
      mai: "Nessuna scadenza",
    },
  },
  password: {
    label: "Password (facoltativa)",
    hint: "Almeno 6 caratteri. Comunicala tu al destinatario: non viene scritta nell'email.",
    tooShort: "La password deve avere almeno 6 caratteri",
    tooLong: "La password può avere al massimo 128 caratteri",
  },
  recipients: {
    label: "Invia per email a (facoltativo)",
    hint: "Ognuno riceve un link personale: così vedi chi ha scaricato. Massimo {max} indirizzi.",
    remove: "Togli {email}",
    add: "Aggiungi {email}",
    invalid: "«{address}» non è un indirizzo email valido",
    tooMany: "Puoi inviare a massimo {max} destinatari",
  },
  message: {
    label: "Messaggio (facoltativo)",
  },
  customer: {
    label: "Cliente collegato (facoltativo)",
  },
  notify: {
    label: "Avvisami quando scaricano",
  },
  deleteOnExpiry: {
    label: "Elimina i file alla scadenza",
    never: "Senza scadenza i file restano finché non elimini il trasferimento.",
    free: "Libera spazio: dopo la scadenza i file non si recuperano più.",
  },
  defaults: {
    files: plural({ one: "{count} file", other: "{count} file" }),
  },
  result: {
    ready: "Il link è pronto.",
    sentTo: plural({ one: "Inviato a {count} destinatario.", other: "Inviato a {count} destinatari." }),
    share: "Link da condividere",
    shareHint: "Il link è pronto: condividilo come preferisci.",
    copy: "Copia",
    copied: "Copiato",
    copiedToast: "Link copiato",
    copyFailed: "Non riesco a copiare: seleziona il link e copialo a mano",
    seeWho: "Vedi chi scarica",
    done: "Fatto",
  },
  copyLink: {
    label: "Copia link",
    copied: "Copiato",
    copyFailed: "Non riesco a copiare il link",
  },
} as const;

export default defineMessages("files-share-form", it, {
  title: {
    label: "Naslov",
    required: "Upiši naslov",
    tooLong: "Naslov je predug (najviše 200 znakova)",
  },
  expiry: {
    label: "Istek",
    newLabel: "Novi istek",
    dateLabel: "Datum isteka",
    until: "Dostupno do {date}",
    never: "Poveznica nikad ne ističe: možeš je opozvati kad god želiš.",
    chooseExpiry: "Odaberi istek",
    invalid: "Neispravan istek",
    chooseDate: "Odaberi datum isteka",
    future: "Istek mora biti budući datum",
    tenYears: "Odaberi istek najkasnije za 10 godina",
    presets: {
      "1g": "1 dan",
      "3g": "3 dana",
      "7g": "7 dana",
      "14g": "14 dana",
      "30g": "30 dana",
      "3m": "3 mjeseca",
      data: "Datum po izboru",
      mai: "Bez isteka",
    },
  },
  password: {
    label: "Lozinka (neobavezna)",
    hint: "Najmanje 6 znakova. Lozinku sam priopći primatelju: ne piše se u e-mailu.",
    tooShort: "Lozinka mora imati najmanje 6 znakova",
    tooLong: "Lozinka može imati najviše 128 znakova",
  },
  recipients: {
    label: "Pošalji e-mailom (neobavezno)",
    hint: "Svaki primatelj dobiva osobnu poveznicu: tako vidiš tko je preuzeo. Najviše {max} adresa.",
    remove: "Ukloni {email}",
    add: "Dodaj {email}",
    invalid: "«{address}» nije valjana e-mail adresa",
    tooMany: "Možeš poslati najviše {max} primatelja",
  },
  message: {
    label: "Poruka (neobavezno)",
  },
  customer: {
    label: "Povezani klijent (neobavezno)",
  },
  notify: {
    label: "Obavijesti me kad preuzmu",
  },
  deleteOnExpiry: {
    label: "Izbriši datoteke po isteku",
    never: "Bez isteka datoteke ostaju dok ne izbrišeš prijenos.",
    free: "Oslobađa prostor: nakon isteka datoteke se više ne mogu vratiti.",
  },
  defaults: {
    files: plural({ one: "{count} datoteka", few: "{count} datoteke", other: "{count} datoteka" }),
  },
  result: {
    ready: "Poveznica je spremna.",
    sentTo: plural({
      one: "Poslano {count} primatelju.",
      few: "Poslano {count} primatelja.",
      other: "Poslano {count} primatelja.",
    }),
    share: "Poveznica za dijeljenje",
    shareHint: "Poveznica je spremna: podijeli je kako želiš.",
    copy: "Kopiraj",
    copied: "Kopirano",
    copiedToast: "Poveznica je kopirana",
    copyFailed: "Ne mogu kopirati: odaberi poveznicu i kopiraj je ručno",
    seeWho: "Vidi tko preuzima",
    done: "Gotovo",
  },
  copyLink: {
    label: "Kopiraj poveznicu",
    copied: "Kopirano",
    copyFailed: "Ne mogu kopirati poveznicu",
  },
});
