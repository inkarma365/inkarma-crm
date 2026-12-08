import { defineMessages } from "../define.ts";

/** Status changes of a project: the header menu, its confirm dialog, the toasts and the WhatsApp button. */
const it = {
  menu: {
    nextAria: "Passa a {status}",
    sendProposal: "Invia proposta",
    changeStatus: "Cambia stato",
    moveTo: "Passa a…",
    emailNoAddress: "Il cliente non ha un'email",
    emailOffForStatus: "Email disattivata per questo stato nelle impostazioni",
  },
  dialog: {
    title: "Passare a «{to}»?",
    description: "Da «{from}» a «{to}». Il cambio resta nella cronologia.",
    sendEmail: "Invia email al cliente",
  },
  toast: {
    statusTitle: "Stato: {label}",
    quoteUpdated: "Proposta aggiornata (versione {version})",
    quoteSent: "Proposta inviata",
    answerRecorded: "Risposta registrata · {label}",
    emailSent: "Email inviata al cliente.",
    emailNoAddress: "Email non inviata: il cliente non ha un'email.",
    emailDisabled: "Email al cliente non inviata.",
    emailError: "Invio dell'email non riuscito: avvisa il cliente in altro modo.",
    whatsappMissing: "{email} WhatsApp: numero di telefono mancante o non valido.",
    followUpDelivery: "Fissa la consegna",
  },
  whatsapp: {
    button: "Avvisa su WhatsApp",
    unavailable: "Numero di telefono mancante o non valido",
  },
} as const;

export default defineMessages("jobs-status", it, {
  menu: {
    nextAria: "Prijeđi na {status}",
    sendProposal: "Pošalji prijedlog",
    changeStatus: "Promijeni status",
    moveTo: "Prijeđi na…",
    emailNoAddress: "Klijent nema e-mail adresu",
    emailOffForStatus: "E-mail je za ovaj status isključen u postavkama",
  },
  dialog: {
    title: "Prijeći na „{to}“?",
    description: "Iz „{from}“ u „{to}“. Promjena ostaje u povijesti.",
    sendEmail: "Pošalji e-mail klijentu",
  },
  toast: {
    statusTitle: "Status: {label}",
    quoteUpdated: "Prijedlog ažuriran (verzija {version})",
    quoteSent: "Prijedlog poslan",
    answerRecorded: "Odgovor zabilježen · {label}",
    emailSent: "E-mail poslan klijentu.",
    emailNoAddress: "E-mail nije poslan: klijent nema e-mail adresu.",
    emailDisabled: "E-mail klijentu nije poslan.",
    emailError: "Slanje e-maila nije uspjelo: obavijesti klijenta na drugi način.",
    whatsappMissing: "{email} WhatsApp: broj telefona nedostaje ili nije ispravan.",
    followUpDelivery: "Zakaži isporuku",
  },
  whatsapp: {
    button: "Obavijesti preko WhatsAppa",
    unavailable: "Broj telefona nedostaje ili nije ispravan",
  },
});
