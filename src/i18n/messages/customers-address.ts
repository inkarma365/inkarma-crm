import { defineMessages, plural } from "../define.ts";

/** Structured address field (Places suggestions included), its summary and the courier notes. */
const it = {
  label: "Indirizzo",
  field: {
    street: "Via",
    streetPlaceholder: "Via e nome",
    number: "Civico",
    postalCode: "CAP",
    city: "Città",
    province: "Provincia",
    provinceShort: "Prov.",
    country: "Nazione",
    notes: "Citofono o note per il corriere",
    notesPlaceholder: "Es. scala B, citofono Rossi",
    legacy: "Da completare: «{text}». Compila i campi qui sotto per poter spedire.",
  },
  edit: {
    button: "Modifica",
    ariaLabel: "Modifica {label}",
  },
  pick: {
    street: "Manca la via.",
    number: "Google non ha il civico: aggiungilo. Senza civico scrivi SNC.",
    postalCode: "Manca il CAP.",
    city: "Manca la città.",
    province: "Scrivi la sigla della provincia, es. FE.",
  },
  summary: {
    noStreet: "Via mancante",
    intercom: "Citofono: {value}",
  },
  badge: {
    verified: "Verificato",
    manual: "Inserito a mano",
    toComplete: "Da completare",
  },
  combobox: {
    unavailable: "Suggerimenti non disponibili. Inserisci l'indirizzo a mano.",
    nothing: "Nessun indirizzo trovato. Controlla la via o inseriscilo a mano.",
    found: plural({ one: "{count} indirizzo trovato.", other: "{count} indirizzi trovati." }),
    chosen: "Indirizzo scelto: {address}.",
    loading: "Cerco…",
    manual: "Inserisci a mano",
    listLabel: "Indirizzi suggeriti",
  },
} as const;

export default defineMessages("customers-address", it, {
  label: "Adresa",
  field: {
    street: "Ulica",
    streetPlaceholder: "Ulica i broj",
    number: "Kućni broj",
    postalCode: "Poštanski broj",
    city: "Grad",
    province: "Županija",
    provinceShort: "Žup.",
    country: "Država",
    notes: "Interfon ili napomena za kurira",
    notesPlaceholder: "Npr. ulaz B, interfon Rossi",
    legacy: "Za dopunu: «{text}». Ispuni polja ispod da bi se mogla poslati pošiljka.",
  },
  edit: {
    button: "Uredi",
    ariaLabel: "Uredi: {label}",
  },
  pick: {
    street: "Nedostaje ulica.",
    number: "Google nema kućni broj: dodaj ga. Bez kućnog broja upiši SNC.",
    postalCode: "Nedostaje poštanski broj.",
    city: "Nedostaje grad.",
    province: "Upiši oznaku županije, npr. FE.",
  },
  summary: {
    noStreet: "Nedostaje ulica",
    intercom: "Interfon: {value}",
  },
  badge: {
    verified: "Provjereno",
    manual: "Upisano ručno",
    toComplete: "Za dopunu",
  },
  combobox: {
    unavailable: "Prijedlozi nisu dostupni. Upiši adresu ručno.",
    nothing: "Nema pronađenih adresa. Provjeri ulicu ili je upiši ručno.",
    found: plural({ one: "Pronađena {count} adresa.", few: "Pronađene {count} adrese.", other: "Pronađeno {count} adresa." }),
    chosen: "Odabrana adresa: {address}.",
    loading: "Tražim…",
    manual: "Upiši ručno",
    listLabel: "Predložene adrese",
  },
});
