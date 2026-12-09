// Namespace server-stored: Italian texts the server keeps in the database or builds as labels, shown
// to an operator in their own language (src/server/stored-errors.ts). Italian matches the source texts.
import { defineMessages } from "../define.ts";

const it = {
  lookup: {
    notFound: "Dominio non registrato: risulta libero",
    rateLimited: "Troppe richieste al registro: nuovo tentativo più tardi",
    timeout: "Il registro non risponde (timeout)",
    unsupported: "TLD non supportato per la ricerca automatica: inserisci la scadenza a mano",
    network: "Impossibile contattare il registro",
    parse: "Il registro ha restituito una risposta non riconosciuta",
    disabled: "Ricerca WHOIS disattivata",
    invalid: "Nome di dominio non valido",
    lostExpiry: "Il registro non ha indicato la scadenza: mostro l'ultima nota, riprovo più tardi",
  },
  email: {
    smtpMissing: "Email non configurata sul server (manca SMTP_HOST): avvisa il cliente in altro modo",
    reminderFailed: "Invio del promemoria non riuscito",
    shareFailed: "Invio dell'email non riuscito: copia il link e mandalo tu",
  },
  drive: {
    folderMissing: "La cartella non esiste",
    destinationMissing: "La cartella di destinazione non esiste",
    destinationGone: "La cartella di destinazione non esiste più",
    entryGone: "«{name}» non esiste più",
  },
  person: {
    customer: "Cliente",
    removedUser: "Utente rimosso",
  },
  renewal: {
    domain: "Dominio {name}",
  },
} as const;

export default defineMessages("server-stored", it, {
  lookup: {
    notFound: "Domena nije registrirana: slobodna je",
    rateLimited: "Previše upita prema registru: novi pokušaj bit će kasnije",
    timeout: "Registar ne odgovara (istek vremena)",
    unsupported: "Automatska provjera ne podržava ovaj TLD: unesi datum isteka ručno",
    network: "Registar nije dostupan",
    parse: "Registar je vratio neprepoznat odgovor",
    disabled: "WHOIS provjera je isključena",
    invalid: "Naziv domene nije ispravan",
    lostExpiry: "Registar nije naveo datum isteka: prikazan je posljednji poznati, novi pokušaj bit će kasnije",
  },
  email: {
    smtpMissing: "E-mail nije postavljen na poslužitelju (nedostaje SMTP_HOST): obavijesti klijenta na drugi način",
    reminderFailed: "Slanje podsjetnika nije uspjelo",
    shareFailed: "Slanje e-maila nije uspjelo: kopiraj poveznicu i pošalji je ručno",
  },
  drive: {
    folderMissing: "Mapa ne postoji",
    destinationMissing: "Odredišna mapa ne postoji",
    destinationGone: "Odredišna mapa više ne postoji",
    entryGone: "„{name}“ više ne postoji",
  },
  person: {
    customer: "Klijent",
    removedUser: "Uklonjeni korisnik",
  },
  renewal: {
    domain: "Domena {name}",
  },
});
