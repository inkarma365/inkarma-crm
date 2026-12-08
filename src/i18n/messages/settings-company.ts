import { defineMessages } from "../define.ts";

/** Impostazioni › Azienda, Preventivi and Link. Field labels of the company come from `labels.company`. */
export default defineMessages(
  "settings-company",
  {
    company: {
      hintName: "Come appare in email, pagine pubbliche e schede progetto",
      hintVat: "11 cifre, senza «IT»",
      hintWebsite: "Con https://",
      hintPrivacyUrl: "Mostrato sulla pagina del preventivo. Con https://, vuoto per non mostrarlo",
      dataTitle: "Dati aziendali",
      dataDescription: "Compaiono sulle schede progetto, nelle email ai clienti e sulle pagine pubbliche.",
      projectsTitle: "Progetti",
      projectsDescription: "Quando un progetto senza movimenti viene segnalato come fermo.",
      staleDays: "Segnala i progetti fermi da (giorni)",
      saved: "Dati aziendali salvati",
    },
    quote: {
      title: "Preventivi",
      description:
        "Cosa stampano la pagina e il PDF del preventivo e come viene inviato di solito. Il testo dell'email resta in Messaggi.",
      amountNote: "Nota sull'importo",
      amountNoteHint:
        "Testo facoltativo sotto il totale. Lo scorporo dell'IVA è già stampato: lascia vuoto per non aggiungere nulla.",
      vatRate: "Aliquota IVA %",
      vatRateHint:
        "Aliquota IVA %, 0 se non applichi l'IVA. Gli importi dei preventivi restano imponibili: sul documento il cliente vede imponibile, IVA e totale.",
      validity: "Validità (giorni)",
      validityHint:
        "«Offerta valida fino al…» stampato sul preventivo, contato dalla data di invio. 0 = nessuna scadenza stampata. È solo informativo: il link non scade e il cliente può approvare anche dopo (lo staff ne è avvisato).",
      attachPdf: "Allega il PDF all'email per impostazione predefinita",
      saved: "Impostazioni salvate",
    },
    links: {
      title: "Link rapidi",
      description: "Compaiono in fondo al menu e si aprono in una nuova scheda. Utili per collegare strumenti esterni.",
      add: "Aggiungi link",
      empty: "Nessun link: aggiungine uno per mostrarlo nel menu.",
      itemAria: "Link {n}",
      fallbackName: "link {n}",
      name: "Nome",
      url: "Indirizzo (URL)",
      urlHint: "Deve iniziare con http:// o https://",
      adminOnly: "Solo amministratori",
      moveUp: "Sposta in alto {name}",
      moveDown: "Sposta in basso {name}",
      remove: "Elimina {name}",
      checkLinks: "Controlla i link evidenziati",
      checkOne: "Controlla i link",
      saved: "Link salvati",
    },
  },
  {
    company: {
      hintName: "Kako se prikazuje u porukama e-pošte, javnim stranicama i projektnim listovima",
      hintVat: "11 znamenki, bez „IT“",
      hintWebsite: "S https://",
      hintPrivacyUrl: "Prikazuje se na stranici ponude. S https://, prazno da se ne prikazuje",
      dataTitle: "Podaci o tvrtki",
      dataDescription: "Prikazuju se na projektnim listovima, u porukama klijentima i na javnim stranicama.",
      projectsTitle: "Projekti",
      projectsDescription: "Kad se projekt bez promjena označava kao zastoj.",
      staleDays: "Označi projekte bez promjena nakon (dana)",
      saved: "Podaci o tvrtki su spremljeni",
    },
    quote: {
      title: "Ponude",
      description:
        "Što se ispisuje na stranici i u PDF-u ponude te kako se obično šalje. Tekst poruke ostaje u Porukama.",
      amountNote: "Napomena uz iznos",
      amountNoteHint:
        "Neobavezan tekst ispod ukupnog iznosa. Izdvajanje PDV-a već je ispisano: ostavi prazno ako ne želiš ništa dodati.",
      vatRate: "Stopa PDV-a %",
      vatRateHint:
        "Stopa PDV-a %, 0 ako ne primjenjuješ PDV. Iznosi ponuda ostaju bez PDV-a: na dokumentu klijent vidi osnovicu, PDV i ukupno.",
      validity: "Valjanost (dana)",
      validityHint:
        "„Ponuda vrijedi do…“ ispisuje se na ponudi, računa se od datuma slanja. 0 = bez ispisanog roka. Samo je informativno: poveznica ne istječe i klijent može odobriti i kasnije (tim se o tome obavještava).",
      attachPdf: "Prema zadanim postavkama priloži PDF poruci",
      saved: "Postavke su spremljene",
    },
    links: {
      title: "Brze poveznice",
      description: "Prikazuju se na dnu izbornika i otvaraju u novoj kartici. Korisne za povezivanje vanjskih alata.",
      add: "Dodaj poveznicu",
      empty: "Nema poveznica: dodaj jednu da se prikaže u izborniku.",
      itemAria: "Poveznica {n}",
      fallbackName: "poveznica {n}",
      name: "Naziv",
      url: "Adresa (URL)",
      urlHint: "Mora počinjati s http:// ili https://",
      adminOnly: "Samo administratori",
      moveUp: "Pomakni gore: {name}",
      moveDown: "Pomakni dolje: {name}",
      remove: "Izbriši: {name}",
      checkLinks: "Provjeri označene poveznice",
      checkOne: "Provjeri poveznice",
      saved: "Poveznice su spremljene",
    },
  },
);
