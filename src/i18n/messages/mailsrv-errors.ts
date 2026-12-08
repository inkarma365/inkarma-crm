import { defineMessages } from "@/i18n/define";

export default defineMessages("mailsrv-errors",
{
  "access": {
    "accountNotFound": "Casella non trovata",
    "adminOnly": "Operazione riservata agli amministratori"
  },
  "accounts": {
    "duplicate": "Esiste già una casella con questo indirizzo",
    "serverChanged": "Hai cambiato il server: inserisci di nuovo la password della casella",
    "unknownUser": "Uno degli utenti non esiste",
    "listChanged": "L'elenco delle caselle è cambiato: ricarica la pagina",
    "passwordUnreadable": "Password della casella illeggibile: reinseriscila in Impostazioni › Caselle"
  },
  "actions": {
    "failed": "Operazione non riuscita. Riprova tra poco.",
    "onlyFromBin": "Puoi eliminare per sempre solo dal Cestino o dallo Spam",
    "tooMany": "Seleziona al massimo {max} messaggi per volta",
    "noArchive": "La casella non ha una cartella Archivio",
    "noTrash": "La casella non ha un Cestino",
    "noJunk": "La casella non ha una cartella Spam",
    "noFolder": "Cartella non trovata",
    "invalidCategory": "Categoria non valida",
    "invalidPriority": "Importanza non valida",
    "pickFuture": "Scegli un momento nel futuro"
  },
  "attachment": {
    "notFound": "Allegato non trovato"
  },
  "message": {
    "notFound": "Messaggio non trovato",
    "moving": "Messaggio in fase di spostamento: riprova tra poco"
  },
  "drafts": {
    "notFound": "Bozza non trovata",
    "stale": "La bozza è stata modificata altrove: ricarica",
    "notEditable": {
      "generazione": "L'assistente sta scrivendo: aspetta che finisca",
      "programmata": "L'invio è programmato: annullalo prima di modificare",
      "in_invio": "Invio in corso: la bozza non si può modificare",
      "inviata": "La bozza è già stata inviata",
      "scartata": "La bozza è stata scartata"
    },
    "notAllowed": "Operazione non consentita",
    "accountDisabledSend": "La casella è disattivata: riattivala per inviare",
    "noRecipient": "Aggiungi almeno un destinatario",
    "tooManyRecipients": "Al massimo {max} destinatari",
    "invalidAddress": "Indirizzo non valido: {address}",
    "noBody": "Scrivi il testo del messaggio",
    "attachmentsTooBig": "Gli allegati superano il limite di {mb} MB",
    "alreadyScheduled": "L'invio è già programmato",
    "pickFutureTime": "Scegli un orario futuro",
    "pickWithinYear": "Scegli un orario entro un anno",
    "tooLate": "Troppo tardi: l'invio è già partito",
    "forwardGone": "L'email da inoltrare non è più nella casella: riaprila e inoltrala di nuovo",
    "nothingToCancel": "Non c'è un invio programmato da annullare",
    "nothingToRetry": "Non c'è un invio da riprovare",
    "reapprove": "Rileggi la bozza e approvala di nuovo"
  },
  "rules": {
    "notFound": "Regola non trovata",
    "pickFolder": "Scegli la cartella di destinazione",
    "listChanged": "L'elenco delle regole è cambiato: ricarica la pagina",
    "invalidSuggestion": "Suggerimento non valido"
  },
  "uploads": {
    "tooMany": "Al massimo {max} allegati",
    "totalTooBig": "Gli allegati superano il limite di {mb} MB in totale",
    "empty": "Il file è vuoto"
  },
  "imap": {
    "auth": "Password rifiutata dal server",
    "unreachable": "Server IMAP non raggiungibile",
    "certificate": "Certificato non valido",
    "altro": "Il server IMAP ha risposto con un errore",
    "timeout": "Connessione scaduta",
    "folderMissing": "Cartella non trovata sul server",
    "messageGone": "Il messaggio non è più sul server",
    "notMoved": "Il server non ha spostato il messaggio",
    "notSaved": "Il server non ha salvato il messaggio"
  },
  "smtp": {
    "authRejected": "Il server SMTP ha rifiutato la password della casella",
    "certificate": "Certificato del server SMTP non valido",
    "noTls": "Il server SMTP non offre una connessione cifrata: controlla porta e sicurezza",
    "interrupted": "La connessione si è interrotta durante l'invio: controlla con il destinatario prima di riprovare",
    "unreachable": "Server SMTP non raggiungibile",
    "envelope": "Il server SMTP ha rifiutato un destinatario o il mittente",
    "envelopeCode": "Il server SMTP ha rifiutato un destinatario o il mittente (codice {code})",
    "tooLarge": "Il server SMTP ha rifiutato il messaggio: è troppo grande",
    "rejected": "Il server SMTP ha rifiutato l'invio",
    "rejectedCode": "Il server SMTP ha rifiutato l'invio (codice {code})"
  },
  "unsubscribe": {
    "unsafeUrl": "Indirizzo di disiscrizione non sicuro: non lo contatto",
    "redirected": "Il sito ha risposto con un reindirizzamento: completa dal sito",
    "unreachable": "Il sito non risponde: riprova più tardi o completa dal sito",
    "unknownHost": "Sito di disiscrizione non trovato",
    "refused": "Il sito ha rifiutato la richiesta (errore {status}): completa dal sito",
    "notFound": "Iscrizione non trovata",
    "spamRefusal": "Disiscriverti da uno spam conferma che l'indirizzo è attivo: segnalalo come spam o bloccalo",
    "noMethod": "Questo mittente non offre un modo per disiscriverti: bloccalo",
    "completeOnSite": "Completa sul sito",
    "done": "Disiscritto",
    "mailSent": "Email di disiscrizione inviata",
    "mailAlreadySent": "Email di disiscrizione già inviata",
    "senderChanged": "Il mittente ha cambiato l'indirizzo di disiscrizione: ricarica la pagina e riprova",
    "failed": "Disiscrizione non riuscita. Riprova tra poco.",
    "nothingToConfirm": "Non c'è una disiscrizione da confermare",
    "notCompleted": "Disiscrizione non completata sul sito",
    "invalidAction": "Operazione non valida"
  }
},
{
  "access": {
    "accountNotFound": "Pretinac nije pronađen",
    "adminOnly": "Radnja je dostupna samo administratorima"
  },
  "accounts": {
    "duplicate": "Pretinac s ovom adresom već postoji",
    "serverChanged": "Poslužitelj je promijenjen: ponovno upiši lozinku pretinca",
    "unknownUser": "Jedan od korisnika ne postoji",
    "listChanged": "Popis pretinaca je promijenjen: ponovno učitaj stranicu",
    "passwordUnreadable": "Lozinka pretinca nije čitljiva: ponovno je unesi u Postavke › Pretinci"
  },
  "actions": {
    "failed": "Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka.",
    "onlyFromBin": "Trajno brisanje moguće je samo iz Otpada ili neželjene pošte",
    "tooMany": "Odaberi najviše {max} poruka odjednom",
    "noArchive": "Pretinac nema mapu Arhiva",
    "noTrash": "Pretinac nema Otpad",
    "noJunk": "Pretinac nema mapu neželjene pošte",
    "noFolder": "Mapa nije pronađena",
    "invalidCategory": "Nevaljana kategorija",
    "invalidPriority": "Nevaljana važnost",
    "pickFuture": "Odaberi vrijeme u budućnosti"
  },
  "attachment": {
    "notFound": "Privitak nije pronađen"
  },
  "message": {
    "notFound": "Poruka nije pronađena",
    "moving": "Poruka se premješta: pokušaj ponovno za nekoliko trenutaka"
  },
  "drafts": {
    "notFound": "Skica nije pronađena",
    "stale": "Skica je promijenjena drugdje: ponovno učitaj",
    "notEditable": {
      "generazione": "Asistent piše: pričekaj da završi",
      "programmata": "Slanje je zakazano: poništi ga prije uređivanja",
      "in_invio": "Slanje je u tijeku: skicu nije moguće urediti",
      "inviata": "Skica je već poslana",
      "scartata": "Skica je odbačena"
    },
    "notAllowed": "Radnja nije dopuštena",
    "accountDisabledSend": "Pretinac je isključen: uključi ga za slanje",
    "noRecipient": "Dodaj barem jednog primatelja",
    "tooManyRecipients": "Najviše {max} primatelja",
    "invalidAddress": "Nevaljana adresa: {address}",
    "noBody": "Napiši tekst poruke",
    "attachmentsTooBig": "Privitci prelaze ograničenje od {mb} MB",
    "alreadyScheduled": "Slanje je već zakazano",
    "pickFutureTime": "Odaberi vrijeme u budućnosti",
    "pickWithinYear": "Odaberi vrijeme unutar godine dana",
    "tooLate": "Prekasno: slanje je već započelo",
    "forwardGone": "E-mail za prosljeđivanje više nije u pretincu: ponovno ga otvori i proslijedi",
    "nothingToCancel": "Nema zakazanog slanja za poništavanje",
    "nothingToRetry": "Nema slanja za ponovni pokušaj",
    "reapprove": "Ponovno pročitaj i odobri skicu"
  },
  "rules": {
    "notFound": "Pravilo nije pronađeno",
    "pickFolder": "Odaberi odredišnu mapu",
    "listChanged": "Popis pravila je promijenjen: ponovno učitaj stranicu",
    "invalidSuggestion": "Nevaljan prijedlog"
  },
  "uploads": {
    "tooMany": "Najviše {max} privitaka",
    "totalTooBig": "Privitci ukupno prelaze ograničenje od {mb} MB",
    "empty": "Datoteka je prazna"
  },
  "imap": {
    "auth": "Poslužitelj je odbio lozinku",
    "unreachable": "IMAP poslužitelj nije dostupan",
    "certificate": "Nevaljan certifikat",
    "altro": "IMAP poslužitelj je vratio pogrešku",
    "timeout": "Vrijeme za povezivanje je isteklo",
    "folderMissing": "Mapa nije pronađena na poslužitelju",
    "messageGone": "Poruka više nije na poslužitelju",
    "notMoved": "Poslužitelj nije premjestio poruku",
    "notSaved": "Poslužitelj nije spremio poruku"
  },
  "smtp": {
    "authRejected": "SMTP poslužitelj je odbio lozinku pretinca",
    "certificate": "Nevaljan certifikat SMTP poslužitelja",
    "noTls": "SMTP poslužitelj ne nudi šifriranu vezu: provjeri priključak i sigurnost",
    "interrupted": "Veza je prekinuta tijekom slanja: provjeri s primateljem prije ponovnog pokušaja",
    "unreachable": "SMTP poslužitelj nije dostupan",
    "envelope": "SMTP poslužitelj je odbio primatelja ili pošiljatelja",
    "envelopeCode": "SMTP poslužitelj je odbio primatelja ili pošiljatelja (šifra {code})",
    "tooLarge": "SMTP poslužitelj je odbio poruku: prevelika je",
    "rejected": "SMTP poslužitelj je odbio slanje",
    "rejectedCode": "SMTP poslužitelj je odbio slanje (šifra {code})"
  },
  "unsubscribe": {
    "unsafeUrl": "Adresa za odjavu nije sigurna: veza nije uspostavljena",
    "redirected": "Stranica je preusmjerila zahtjev: dovrši na stranici",
    "unreachable": "Stranica ne odgovara: pokušaj kasnije ili dovrši na stranici",
    "unknownHost": "Stranica za odjavu nije pronađena",
    "refused": "Stranica je odbila zahtjev (pogreška {status}): dovrši na stranici",
    "notFound": "Pretplata nije pronađena",
    "spamRefusal": "Odjava s neželjene pošte potvrđuje da je adresa aktivna: označi je kao neželjenu ili blokiraj",
    "noMethod": "Ovaj pošiljatelj ne nudi odjavu: blokiraj ga",
    "completeOnSite": "Dovrši na stranici",
    "done": "Pretplata odjavljena",
    "mailSent": "E-mail za odjavu je poslan",
    "mailAlreadySent": "E-mail za odjavu već je poslan",
    "senderChanged": "Pošiljatelj je promijenio adresu za odjavu: ponovno učitaj stranicu i pokušaj ponovno",
    "failed": "Odjava nije uspjela. Pokušaj ponovno za nekoliko trenutaka.",
    "nothingToConfirm": "Nema odjave za potvrdu",
    "notCompleted": "Odjava nije dovršena na stranici",
    "invalidAction": "Nevaljana radnja"
  }
},
);
