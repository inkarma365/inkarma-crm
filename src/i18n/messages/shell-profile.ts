import { defineMessages } from "../define.ts";

/** Profilo: the name, notifications, password and this-device blocks (the language block is profile-language). */
export default defineMessages(
  "shell-profile",
  {
    page: {
      metaTitle: "Profilo · inKarma CRM",
      title: "Profilo",
      name: "Il tuo nome",
      nameDescription: "Compare nei progetti, nella timeline e nelle notifiche.",
      notifications: "Notifiche",
      notificationsDescription: "Come vuoi essere avvisato quando un progetto ti riguarda.",
      device: "Questo dispositivo",
      deviceDescription: "Le notifiche push si attivano su ogni telefono o computer che usi.",
      google: "Google Calendar",
      googleDescription:
        "Gli appuntamenti assegnati a te, con i promemoria, nel Google Calendar del tuo telefono. Le modifiche fatte da lì tornano nel CRM.",
      phoneCalendar: "Calendario sul telefono",
      phoneCalendarDescription:
        "Il link di abbonamento (ultimi 30 giorni e prossimi 6 mesi) serve soprattutto al Calendario di Apple, o a chi non collega Google qui sopra. Chi ha il link vede i tuoi appuntamenti: non condividerlo.",
      password: "Password",
      passwordDescription: "Cambiala qui; le altre sessioni aperte verranno chiuse se lo scegli.",
    },
    name: {
      label: "Nome",
      hint: "Come ti vedono i colleghi nei progetti.",
      save: "Salva nome",
      saved: "Nome aggiornato",
    },
    notify: {
      push: "Notifiche push",
      pushHint:
        "Sui dispositivi dove le hai attivate: nuovi progetti assegnati, proposte approvate o rifiutate, schede progetto firmate.",
      email: "Notifiche email",
      emailHint: "Le stesse notifiche, anche per email.",
      saved: "Preferenze salvate",
    },
    password: {
      current: "Password attuale",
      new: "Nuova password",
      minHint: "Almeno {min} caratteri.",
      repeat: "Ripeti la nuova password",
      revoke: "Esci dagli altri dispositivi",
      submit: "Cambia password",
      saved: "Password cambiata",
      savedDescription: "Gli altri dispositivi dovranno accedere di nuovo.",
    },
  },
  {
    page: {
      metaTitle: "Profil · inKarma CRM",
      title: "Profil",
      name: "Tvoje ime",
      nameDescription: "Prikazuje se u projektima, na vremenskoj crti i u obavijestima.",
      notifications: "Obavijesti",
      notificationsDescription: "Kako želiš biti obaviješten kad se projekt tiče tebe.",
      device: "Ovaj uređaj",
      deviceDescription: "Push obavijesti uključuju se na svakom telefonu ili računalu koje koristiš.",
      google: "Google Calendar",
      googleDescription:
        "Termini dodijeljeni tebi, s podsjetnicima, u Google kalendaru na tvom telefonu. Izmjene napravljene tamo vraćaju se u CRM.",
      phoneCalendar: "Kalendar na telefonu",
      phoneCalendarDescription:
        "Poveznica za pretplatu (zadnjih 30 dana i sljedećih 6 mjeseci) služi prije svega Apple kalendaru ili onima koji ovdje ne povezuju Google. Tko ima poveznicu, vidi tvoje termine: ne dijeli je.",
      password: "Lozinka",
      passwordDescription: "Promijeni je ovdje; ostale otvorene sesije bit će zatvorene ako to odabereš.",
    },
    name: {
      label: "Ime",
      hint: "Kako te kolege vide u projektima.",
      save: "Spremi ime",
      saved: "Ime je ažurirano",
    },
    notify: {
      push: "Push obavijesti",
      pushHint:
        "Na uređajima na kojima si ih uključio: novi dodijeljeni projekti, odobrene ili odbijene ponude, potpisani listovi projekta.",
      email: "Obavijesti e-mailom",
      emailHint: "Iste obavijesti, i e-mailom.",
      saved: "Postavke su spremljene",
    },
    password: {
      current: "Trenutna lozinka",
      new: "Nova lozinka",
      minHint: "Najmanje {min} znakova.",
      repeat: "Ponovi novu lozinku",
      revoke: "Odjavi ostale uređaje",
      submit: "Promijeni lozinku",
      saved: "Lozinka je promijenjena",
      savedDescription: "Ostali uređaji morat će se ponovno prijaviti.",
    },
  },
);
