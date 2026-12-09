// Namespace files-transfer: the "Nuovo trasferimento" wizard (choose archive and files, details,
// sending, done). Shared fields and the share form live in files-share-form.
import { defineMessages } from "../define.ts";

const it = {
  steps: {
    label: "Passi",
    files: "File",
    details: "Dettagli",
    send: "Invio",
  },
  storageHint: {
    hetzner: "Consigliato: ha tanto spazio, anche per i file grandi.",
    locale: "Poco spazio disponibile: va bene solo per file piccoli.",
    notConfigured: "Non configurato: chiedi all'amministratore",
  },
  status: {
    preparing: "Preparo la cartella del trasferimento…",
    uploading: "Carico i file…",
    finalizing: "Creo il link e invio le email…",
  },
  toast: {
    sent: "Trasferimento inviato",
    ready: "Trasferimento pronto",
  },
  pick: {
    heading: "Scegli archivio e file",
    legend: "Dove salvare i file",
    radioGroup: "Archivio",
    dropping: "Rilascia qui i file",
    dropHint: "Trascina qui i file o tocca per sceglierli",
    dropNote: "Anche file molto grandi: vengono caricati a pezzi.",
    removeOf: "Togli {name}",
    summary: "{files} · {size}",
    bigOnLocale: "Stai caricando più di 1 GB sul disco del server, che ha poco spazio: meglio scegliere Hetzner.",
    next: "Avanti",
  },
  details: {
    summary: "{files} · {size} · {storage}",
    back: "Indietro",
    submitSend: "Carica e invia",
    submitLink: "Carica e crea il link",
  },
  send: {
    title: "Invio in corso",
    totalProgress: "Avanzamento totale",
    panelTitle: "File",
    someFailed: "Alcuni file non sono stati caricati: riprovali con l'icona accanto al file, oppure annulla il trasferimento.",
    retry: "Riprova",
    cancel: "Annulla il trasferimento",
    wait: "Un attimo…",
  },
  done: {
    title: "Trasferimento pronto",
    again: "Nuovo trasferimento",
  },
  unsaved: {
    sendingDesc: "Se esci ora, il caricamento si interrompe e il trasferimento non viene inviato.",
    draftTitle: "Trasferimento non inviato",
    draftDesc: "Se esci ora, i file scelti e i dati inseriti andranno persi.",
  },
} as const;

export default defineMessages("files-transfer", it, {
  steps: {
    label: "Koraci",
    files: "Datoteke",
    details: "Pojedinosti",
    send: "Slanje",
  },
  storageHint: {
    hetzner: "Preporučeno: ima puno prostora, i za velike datoteke.",
    locale: "Malo slobodnog prostora: prikladno samo za male datoteke.",
    notConfigured: "Nije postavljeno: zatraži od administratora",
  },
  status: {
    preparing: "Pripremam mapu za prijenos…",
    uploading: "Prenosim datoteke…",
    finalizing: "Stvaram poveznicu i šaljem e-mailove…",
  },
  toast: {
    sent: "Prijenos je poslan",
    ready: "Prijenos je spreman",
  },
  pick: {
    heading: "Odaberi arhiv i datoteke",
    legend: "Gdje spremiti datoteke",
    radioGroup: "Arhiv",
    dropping: "Ispusti datoteke ovdje",
    dropHint: "Povuci datoteke ovdje ili dodirni za odabir",
    dropNote: "I vrlo velike datoteke: prenose se u dijelovima.",
    removeOf: "Ukloni {name}",
    summary: "{files}, ukupno {size}",
    bigOnLocale: "Prenosiš više od 1 GB na disk poslužitelja, a na njemu je malo prostora: bolje je odabrati Hetzner.",
    next: "Dalje",
  },
  details: {
    summary: "{files}, ukupno {size}, {storage}",
    back: "Natrag",
    submitSend: "Prenesi i pošalji",
    submitLink: "Prenesi i stvori poveznicu",
  },
  send: {
    title: "Slanje u tijeku",
    totalProgress: "Ukupan napredak",
    panelTitle: "Datoteke",
    someFailed: "Neke datoteke nisu prenesene: pokušaj ih ponovno ikonom uz datoteku ili otkaži prijenos.",
    retry: "Pokušaj ponovno",
    cancel: "Otkaži prijenos",
    wait: "Trenutak…",
  },
  done: {
    title: "Prijenos je spreman",
    again: "Novi prijenos",
  },
  unsaved: {
    sendingDesc: "Ako sada izađeš, prijenos se prekida i ne šalje se.",
    draftTitle: "Prijenos nije poslan",
    draftDesc: "Ako sada izađeš, odabrane datoteke i uneseni podaci bit će izgubljeni.",
  },
});
