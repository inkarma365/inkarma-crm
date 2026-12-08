import { defineMessages } from "../define.ts";

/** Reply composer and internal notes of a support request. The portal footer is Italian (the customer reads it). */
const it = {
  section: "Rispondi",
  tabs: {
    reply: "Rispondi al cliente",
    note: "Nota interna",
  },
  after: {
    waiting: "Poi: in attesa del cliente",
    working: "Poi: resta in lavorazione",
    resolved: "Poi: segna come risolta",
    aria: "Cosa succede dopo l'invio",
  },
  note: {
    hint: "Visibile solo allo staff, mai al cliente.",
    add: "Aggiungi nota",
    added: "Nota aggiunta",
  },
  blocked: {
    cannotReply: "Non si può rispondere a questa richiesta (spam, unita o non ancora confermata).",
    locked: "C'è una risposta in invio o con un errore: la trovi nella conversazione, con «Annulla» o «Riprova». Poi potrai scriverne un'altra.",
  },
  ai: {
    instructions: "Indicazioni per la bozza (facoltative)",
    instructionsAria: "Indicazioni per la bozza AI",
    draft: "Bozza AI",
    ready: "Bozza pronta: controllala prima di inviare",
    replace: "Il testo che hai scritto verrà sostituito dalla bozza.",
    replaceAction: "Sostituisci",
    keepMine: "Tieni il mio testo",
  },
  canned: {
    button: "Risposte pronte",
    label: "Inserisci nel testo",
  },
  text: {
    label: "Testo della risposta",
    placeholder: "Scrivi la risposta al cliente",
    empty: "Scrivi il testo della risposta",
  },
  upload: {
    failed: "Caricamento non riuscito: riprova",
    removeFailed: "Non sono riuscito a togliere l'allegato",
  },
  reload: "Ricarica la bozza",
  send: "Invia",
  sent: "Risposta in invio: puoi annullare per qualche secondo",
  discard: "Scarta",
  status: {
    saving: "Salvo…",
    error: "Non salvata",
    saved: "Bozza salvata",
  },
} as const;

export default defineMessages("tickets-composer", it, {
  section: "Odgovori",
  tabs: {
    reply: "Odgovori klijentu",
    note: "Interna bilješka",
  },
  after: {
    waiting: "Zatim: čeka klijenta",
    working: "Zatim: ostaje u obradi",
    resolved: "Zatim: označi kao riješen",
    aria: "Što slijedi nakon slanja",
  },
  note: {
    hint: "Vidljivo samo osoblju, nikad klijentu.",
    add: "Dodaj bilješku",
    added: "Bilješka dodana",
  },
  blocked: {
    cannotReply: "Na ovaj zahtjev nije moguće odgovoriti (neželjena pošta, spojen ili još nepotvrđen).",
    locked: "Odgovor se šalje ili je pao: nalazi se u razgovoru, s „Odustani” ili „Pokušaj ponovno”. Nakon toga možeš napisati novi.",
  },
  ai: {
    instructions: "Upute za nacrt (neobavezno)",
    instructionsAria: "Upute za AI skicu",
    draft: "AI skica",
    ready: "Skica je spremna: provjeri je prije slanja",
    replace: "Uneseni tekst bit će zamijenjen skicom.",
    replaceAction: "Zamijeni",
    keepMine: "Zadrži moj tekst",
  },
  canned: {
    button: "Gotovi odgovori",
    label: "Umetni u tekst",
  },
  text: {
    label: "Tekst odgovora",
    placeholder: "Napiši odgovor klijentu",
    empty: "Napiši tekst odgovora",
  },
  upload: {
    failed: "Prijenos nije uspio: pokušaj ponovno",
    removeFailed: "Prilog nije bilo moguće ukloniti.",
  },
  reload: "Osvježi skicu",
  send: "Pošalji",
  sent: "Odgovor se šalje: možeš odustati nekoliko sekundi",
  discard: "Odbaci",
  status: {
    saving: "Spremam…",
    error: "Nije spremljeno",
    saved: "Skica spremljena",
  },
});
