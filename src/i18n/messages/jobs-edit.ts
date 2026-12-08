import { defineMessages } from "../define.ts";

/** Project editing and the "new project" page (operator UI). */
const it = {
  new: {
    meta: "Nuovo progetto · inKarma CRM",
    title: "Nuovo progetto",
  },
  dialog: {
    open: "Modifica progetto",
    description: "Le modifiche vengono annotate nella cronologia.",
    save: "Salva modifiche",
    saved: "Progetto aggiornato",
  },
  field: {
    title: "Titolo",
    brief: "Brief",
    urgency: "Urgenza",
    deadline: "Consegna prevista",
    domain: "Dominio",
    noDomain: "Nessun dominio",
    linked: "Progetto collegato",
    noCandidates: "Il cliente non ha altri progetti da collegare.",
  },
  hint: {
    categories: "Cambiando le categorie o i servizi le regole di assegnazione vengono rivalutate.",
    urgency: "Cambiando l'urgenza le regole di assegnazione vengono rivalutate.",
  },
  validation: {
    titleRequired: "Scrivi il nome del progetto",
    categoryRequired: "Scegli almeno una categoria",
    briefMin: "Descrivi il brief (almeno {min} caratteri)",
  },
  stale: {
    message: "Il progetto è stato aggiornato da un altro utente.",
    hint: "Le tue modifiche restano; gli altri campi prendono i valori aggiornati.",
    retry: "Aggiorna e riprova",
  },
} as const;

export default defineMessages("jobs-edit", it, {
  new: {
    meta: "Novi projekt · inKarma CRM",
    title: "Novi projekt",
  },
  dialog: {
    open: "Uredi projekt",
    description: "Izmjene se bilježe u povijesti.",
    save: "Spremi izmjene",
    saved: "Projekt je ažuriran",
  },
  field: {
    title: "Naslov",
    brief: "Brief",
    urgency: "Hitnost",
    deadline: "Predviđena isporuka",
    domain: "Domena",
    noDomain: "Nema domene",
    linked: "Povezani projekt",
    noCandidates: "Klijent nema drugih projekata za povezivanje.",
  },
  hint: {
    categories: "Promjenom kategorija ili usluga ponovno se procjenjuju pravila dodjele.",
    urgency: "Promjenom hitnosti ponovno se procjenjuju pravila dodjele.",
  },
  validation: {
    titleRequired: "Napiši naziv projekta",
    categoryRequired: "Odaberi barem jednu kategoriju",
    briefMin: "Opiši brief (najmanje {min} znakova)",
  },
  stale: {
    message: "Projekt je u međuvremenu ažurirao drugi korisnik.",
    hint: "Tvoje izmjene ostaju; ostala polja preuzimaju ažurirane vrijednosti.",
    retry: "Ažuriraj i pokušaj ponovno",
  },
});
