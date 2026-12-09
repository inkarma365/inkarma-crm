import { defineMessages } from "../define.ts";

/** The language bits of the profile page and of Impostazioni › Utenti. Language names are never translated. */
export default defineMessages(
  "profile-language",
  {
    title: "Lingua",
    description: "La lingua in cui vedi il CRM. Vale solo per il tuo account.",
    label: "Lingua",
    hint: "Cambia subito, su tutti i tuoi dispositivi.",
    save: "Salva lingua",
    saved: "Lingua aggiornata",
    invalid: "Lingua non valida",
    userLabel: "Lingua",
    userHint: "Lingua in cui l'utente vede il CRM e le notifiche.",
    changeFor: "Cambia lingua",
    changedFor: "Lingua di {name}: {language}",
  },
  {
    title: "Jezik",
    description: "Jezik na kojem vidiš CRM. Vrijedi samo za tvoj račun.",
    label: "Jezik",
    hint: "Promjena je odmah vidljiva na svim tvojim uređajima.",
    save: "Spremi jezik",
    saved: "Jezik je ažuriran",
    invalid: "Neispravan jezik",
    userLabel: "Jezik",
    userHint: "Jezik na kojem korisnik vidi CRM i obavijesti.",
    changeFor: "Promijeni jezik",
    changedFor: "Jezik korisnika {name}: {language}",
  },
);
