import { defineMessages } from "../define.ts";

/**
 * Business errors and validation messages raised by the server modules of the notifications area
 * (events, tasks, quotes, signature, job edits, test emails). The Italian text is what logs and
 * tests see; the UI renders the same key in the user's language.
 */
const it = {
  job: {
    notFound: "Progetto non trovato",
    closed: "Il progetto è chiuso: riaprilo per modificarlo",
    stale: "Il progetto è stato aggiornato da un altro utente: ricarica la pagina",
    briefLong: "Brief troppo lungo (massimo {max} caratteri)",
    linkMissing: "Il progetto collegato non esiste",
    linkInvalid: "Puoi collegare solo un altro progetto dello stesso cliente",
  },
  customer: {
    notFound: "Cliente non trovato",
  },
  user: {
    notFound: "Utente non trovato",
    inactive: "Utente non attivo: non può essere assegnato",
    lastAssignee: "Deve restare almeno un assegnatario",
    personNotFound: "Persona non trovata o disattivata",
  },
  event: {
    notFound: "Appuntamento non trovato",
    titleRequired: "Scrivi un titolo",
    titleLong: "Titolo: al massimo {max} caratteri",
    timeInvalid: "Ora non valida",
    kindInvalid: "Tipo di appuntamento non valido",
    requestInvalid: "Richiesta non valida",
    dateInvalid: "Data non valida",
    peopleRequired: "Scegli almeno una persona",
    peopleTooMany: "Troppe persone",
    startRequired: "Indica l'ora di inizio",
    endRequired: "Indica l'ora di fine",
    endBeforeStart: "L'ora di fine deve essere dopo l'inizio",
  },
  task: {
    notFound: "Attività non trovata",
    forbidden: "Non puoi modificare questa attività",
    titleRequired: "Scrivi cosa c'è da fare",
    titleLong: "Titolo: al massimo {max} caratteri",
    dateInvalid: "Data non valida",
  },
  signature: {
    notPng: "Firma non valida: serve un'immagine PNG. Cancella e firma di nuovo",
    tooLarge: "Firma troppo grande (massimo 300 KB): cancella e firma di nuovo",
    alreadySigned: "La scheda progetto è già firmata: conferma la sostituzione della firma",
    scanMissing: "Scansione della firma non trovata: caricala di nuovo",
    linkClosed: "Progetto chiuso: la firma online non è più disponibile",
    emailFailed: "Invio dell'email non riuscito: copia il link o invialo su WhatsApp",
    conditionsChanged: "Le condizioni sono state aggiornate: ricarica la pagina",
  },
  quote: {
    amountInvalid: "Importo non valido",
    amountPositive: "L'importo deve essere maggiore di zero",
    amountMax: "L'importo non può superare {max}",
    descriptionRequired: "Scrivi la descrizione del preventivo",
    descriptionLong: "La descrizione può contenere al massimo {max} caratteri",
    projectClosed: "Il progetto è chiuso: non si può inviare un preventivo",
    alreadyAnswered: "La risposta a questo preventivo è già registrata",
    noPending: "Nessun preventivo in attesa di risposta",
    viaDialog: "Per passare a «Proposta inviata» usa «Invia preventivo»: servono importo e descrizione",
    answerViaDialog:
      "Il preventivo attende la risposta del cliente: per approvarlo o rifiutarlo usa «Registra risposta»",
    decisionInvalid: "Scegli approvato o rifiutato",
    channelInvalid: "Scegli il canale della risposta",
  },
  push: {
    unsupported: "Servizio di notifiche non supportato",
  },
  google: {
    notLinked: "Google Calendar non collegato",
    reminderInvalid: "Promemoria non valido",
  },
  email: {
    notFound: "Email non trovata",
    rateLimited: "Hai inviato troppe prove: riprova tra qualche minuto",
    noAddress: "Aggiungi un indirizzo email al tuo account per ricevere la prova",
    smtpMissing: "Email non configurata sul server (manca SMTP_HOST): avvisa il cliente in altro modo",
    testFailed: "Invio della prova non riuscito: riprova tra poco",
  },
} as const;

export default defineMessages("notify-errors", it, {
  job: {
    notFound: "Projekt nije pronađen",
    closed: "Projekt je zatvoren: ponovno ga otvori za uređivanje",
    stale: "Projekt je ažurirao drugi korisnik: ponovno učitaj stranicu",
    briefLong: "Brief je predug (najviše {max} znakova)",
    linkMissing: "Povezani projekt ne postoji",
    linkInvalid: "Možeš povezati samo drugi projekt istog klijenta",
  },
  customer: {
    notFound: "Klijent nije pronađen",
  },
  user: {
    notFound: "Korisnik nije pronađen",
    inactive: "Korisnik nije aktivan: ne može biti dodijeljen",
    lastAssignee: "Mora ostati barem jedna dodijeljena osoba",
    personNotFound: "Osoba nije pronađena ili je deaktivirana",
  },
  event: {
    notFound: "Termin nije pronađen",
    titleRequired: "Upiši naslov",
    titleLong: "Naslov: najviše {max} znakova",
    timeInvalid: "Neispravno vrijeme",
    kindInvalid: "Neispravna vrsta termina",
    requestInvalid: "Neispravan zahtjev",
    dateInvalid: "Neispravan datum",
    peopleRequired: "Odaberi barem jednu osobu",
    peopleTooMany: "Previše osoba",
    startRequired: "Navedi vrijeme početka",
    endRequired: "Navedi vrijeme završetka",
    endBeforeStart: "Vrijeme završetka mora biti nakon početka",
  },
  task: {
    notFound: "Zadatak nije pronađen",
    forbidden: "Ne možeš urediti ovaj zadatak",
    titleRequired: "Upiši što treba obaviti",
    titleLong: "Naslov: najviše {max} znakova",
    dateInvalid: "Neispravan datum",
  },
  signature: {
    notPng: "Neispravan potpis: potrebna je PNG slika. Obriši i potpiši ponovno",
    tooLarge: "Potpis je prevelik (najviše 300 KB): obriši i potpiši ponovno",
    alreadySigned: "Projektni list je već potpisan: potvrdi zamjenu potpisa",
    scanMissing: "Skeniran potpis nije pronađen: prenesi ga ponovno",
    linkClosed: "Projekt je zatvoren: online potpis više nije dostupan",
    emailFailed: "Slanje e-maila nije uspjelo: kopiraj poveznicu ili je pošalji putem WhatsAppa",
    conditionsChanged: "Uvjeti su ažurirani: ponovno učitaj stranicu",
  },
  quote: {
    amountInvalid: "Neispravan iznos",
    amountPositive: "Iznos mora biti veći od nule",
    amountMax: "Iznos ne smije prelaziti {max}",
    descriptionRequired: "Upiši opis ponude",
    descriptionLong: "Opis može sadržavati najviše {max} znakova",
    projectClosed: "Projekt je zatvoren: ponuda se ne može poslati",
    alreadyAnswered: "Odgovor na ovu ponudu već je zabilježen",
    noPending: "Nema ponude koja čeka odgovor",
    viaDialog: "Za prijelaz na „Prijedlog poslan“ koristi „Pošalji ponudu“: potrebni su iznos i opis",
    answerViaDialog:
      "Ponuda čeka odgovor klijenta: za odobrenje ili odbijanje koristi „Zabilježi odgovor“",
    decisionInvalid: "Odaberi odobreno ili odbijeno",
    channelInvalid: "Odaberi kanal odgovora",
  },
  push: {
    unsupported: "Usluga obavijesti nije podržana",
  },
  google: {
    notLinked: "Google Calendar nije povezan",
    reminderInvalid: "Podsjetnik nije valjan",
  },
  email: {
    notFound: "E-mail nije pronađen",
    rateLimited: "Previše testnih poruka: pokušaj ponovno za nekoliko minuta",
    noAddress: "Dodaj e-mail adresu svom računu da primiš testnu poruku",
    smtpMissing: "E-pošta nije podešena na poslužitelju (nedostaje SMTP_HOST): obavijesti klijenta na drugi način",
    testFailed: "Slanje testne poruke nije uspjelo: pokušaj ponovno za nekoliko trenutaka",
  },
});
