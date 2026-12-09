import { defineMessages, plural } from "../define.ts";

/** The list of the support desk: selection, bulk actions and the row of each request. */
const it = {
  select: {
    all: "Seleziona tutte le richieste della pagina",
    one: "Scegli {code}",
  },
  pageCount: "{count} in questa pagina",
  toolbar: "Azioni sulle richieste scelte",
  chosen: plural({ one: "{count} scelta", other: "{count} scelte" }),
  bulk: {
    assignTo: "Assegna a",
    assigned: "Assegnate",
    none: "Nessuno",
    unassigned: "Assegnazione tolta",
    changeStatus: "Cambia stato",
    statusChanged: "Stato cambiato",
    spam: "Spam",
    spamMarked: "Segnate come spam",
    deselect: "Deseleziona",
    partial: "{what}: {done} fatte, {failed} no ({error})",
    done: plural({ one: "{what}: {count} richiesta", other: "{what}: {count} richieste" }),
  },
  row: {
    unconfirmed: "In attesa di conferma del cliente",
    blocking: "Blocca il lavoro",
    needsReply: "Da rispondere",
    unassigned: "Non assegnata",
  },
} as const;

export default defineMessages("tickets-list", it, {
  select: {
    all: "Odaberi sve zahtjeve na stranici",
    one: "Odaberi {code}",
  },
  pageCount: "{count} na ovoj stranici",
  toolbar: "Radnje nad odabranim zahtjevima",
  chosen: plural({ one: "{count} odabran", few: "{count} odabrana", other: "{count} odabranih" }),
  bulk: {
    assignTo: "Dodijeli",
    assigned: "Dodijeljeni",
    none: "Nitko",
    unassigned: "Dodjela uklonjena",
    changeStatus: "Promijeni status",
    statusChanged: "Status promijenjen",
    spam: "Neželjena pošta",
    spamMarked: "Označeno kao neželjena pošta",
    deselect: "Poništi odabir",
    partial: "{what}: {done} uspješno, {failed} neuspješno ({error})",
    done: plural({ one: "{what}: {count} zahtjev", few: "{what}: {count} zahtjeva", other: "{what}: {count} zahtjeva" }),
  },
  row: {
    unconfirmed: "Čeka se potvrda klijenta",
    blocking: "Blokira rad",
    needsReply: "Za odgovor",
    unassigned: "Nije dodijeljen",
  },
});
