import { defineMessages } from "../define.ts";

/** Profilo › Google Calendar and Calendario sul telefono (the ICS subscription link). */
export default defineMessages(
  "shell-calendar",
  {
    google: {
      intro:
        "Collega l'account Google che usi sul telefono: il CRM crea un calendario «inKarma CRM» con i tuoi appuntamenti e i promemoria. Se sposti o crei un evento in quel calendario, la modifica torna nel CRM.",
      connect: "Collega Google Calendar",
      notConfigured: "Non configurato: chiedi all'amministratore.",
      notConfiguredAction: "Google Calendar non è configurato",
      connected:
        "Google Calendar collegato. Gli appuntamenti arrivano nel calendario «inKarma CRM» entro un paio di minuti.",
      genericFailure: "Collegamento non riuscito. Riprova tra poco.",
      account: "Account",
      status: "Stato",
      revoked: "Scollegato da Google: ricollega",
      error: "Errore: {error}",
      errorFallback: "sincronizzazione non riuscita",
      synced: "Sincronizzato · ultimo aggiornamento {when}",
      waitingFirst: "In attesa della prima sincronizzazione",
      lastUpdateToday: "alle {time}",
      lastUpdateDay: "il {date} alle {time}",
      reconnect: "Ricollega",
      timedReminder: "Promemoria per gli appuntamenti",
      allDayReminder: "Promemoria per le scadenze di tutto il giorno",
      remindersSaved: "Promemoria salvati",
      remindersHint: "Gli appuntamenti si aggiornano su Google entro un paio di minuti.",
      sync: "Sincronizza ora",
      syncDone: "Sincronizzazione completata.",
      syncDoneToast: "Sincronizzazione completata",
      revokedMessage: "Google ha scollegato il CRM: ricollega l'account.",
      syncFailed: "Sincronizzazione non riuscita.",
      disconnect: "Scollega",
      disconnectTitle: "Scollegare Google Calendar?",
      disconnectDescription:
        "Il calendario «inKarma CRM» verrà rimosso dall'account Google, con tutti i suoi eventi. Gli appuntamenti nel CRM restano dove sono.",
      disconnectConfirm: "Scollega Google",
      disconnected: "Google Calendar scollegato",
      disconnectedDescription: "Il calendario «inKarma CRM» è stato rimosso dall'account Google.",
      icsHint:
        "Se avevi aggiunto a Google il link del calendario qui sotto, rimuovilo per non vedere gli appuntamenti due volte.",
      notice: {
        annullato: "Collegamento annullato: non è stato collegato nessun account. Puoi riprovare quando vuoi.",
        sessione:
          "Il collegamento è scaduto o non è valido (la richiesta dura 10 minuti). Riprova da «Collega Google Calendar».",
        scope_mancante: "Non hai dato il permesso al calendario: riprova e lascia la spunta su Google Calendar.",
        scambio_fallito:
          "Google non ha completato il collegamento. Riprova tra poco; se succede ancora, avvisa l'amministratore.",
        email_mancante:
          "Google non ha comunicato l'indirizzo email dell'account. Riprova scegliendo l'account e concedendo l'accesso all'email.",
        non_configurato: "Google Calendar non è configurato su questo CRM: chiedi all'amministratore.",
      },
    },
    reminder: {
      none: "Nessuno",
      timed10: "10 minuti prima",
      timed30: "30 minuti prima",
      timed60: "1 ora prima",
      timed120: "2 ore prima",
      timed1440: "1 giorno prima",
      timedMinutes: "{min} minuti prima",
      allDay900: "Alle 9 del giorno prima",
      allDay360: "Alle 18 del giorno prima",
      allDay2340: "2 giorni prima alle 9",
      allDayMinutes: "{min} minuti prima della mezzanotte",
    },
    ics: {
      title: "Link di abbonamento",
      copyFailed: "Copia non riuscita: seleziona il link e copialo a mano",
      copiedLive: "Link copiato",
      newLink: "Nuovo link creato",
      newLinkDescription: "Aggiorna l'abbonamento nei tuoi calendari.",
      googleLabel: "Google Calendar",
      googleHow:
        "(dal computer): Altri calendari → + → Da URL, incolla il link. Google lo aggiorna ogni qualche ora.",
      appleLabel: "iPhone / Mac",
      openLink: "apri il link nel Calendario",
      appleOr:
        "oppure Impostazioni → Calendario → Account → Aggiungi account → Altro → Aggiungi calendario sottoscritto.",
      regenerate: "Rigenera link",
      regenerateTitle: "Rigenerare il link?",
      regenerateDescription:
        "Usalo se il link è finito nelle mani sbagliate. Dopo dovrai abbonarti di nuovo nei tuoi calendari.",
      regenerateWarning:
        "Il link attuale smette subito di funzionare: i calendari abbonati non si aggiorneranno più.",
      regenerateConfirm: "Rigenera",
    },
  },
  {
    google: {
      intro:
        "Poveži Google račun koji koristiš na telefonu: CRM stvara kalendar „inKarma CRM“ s tvojim terminima i podsjetnicima. Ako u tom kalendaru pomakneš ili stvoriš događaj, promjena se vraća u CRM.",
      connect: "Poveži Google kalendar",
      notConfigured: "Nije postavljeno: zatraži od administratora.",
      notConfiguredAction: "Google kalendar nije postavljen",
      connected:
        "Google kalendar je povezan. Termini se pojavljuju u kalendaru „inKarma CRM“ unutar nekoliko minuta.",
      genericFailure: "Povezivanje nije uspjelo. Pokušaj ponovno za nekoliko trenutaka.",
      account: "Račun",
      status: "Stanje",
      revoked: "Google je odspojio: poveži ponovno",
      error: "Greška: {error}",
      errorFallback: "sinkronizacija nije uspjela",
      synced: "Sinkronizirano · zadnje ažuriranje {when}",
      waitingFirst: "Čeka se prva sinkronizacija",
      lastUpdateToday: "u {time}",
      lastUpdateDay: "{date} u {time}",
      reconnect: "Poveži ponovno",
      timedReminder: "Podsjetnik za termine",
      allDayReminder: "Podsjetnik za rokove za cijeli dan",
      remindersSaved: "Podsjetnici su spremljeni",
      remindersHint: "Termini se na Googleu ažuriraju unutar nekoliko minuta.",
      sync: "Sinkroniziraj sada",
      syncDone: "Sinkronizacija je završena.",
      syncDoneToast: "Sinkronizacija je završena",
      revokedMessage: "Google je odspojio CRM: poveži račun ponovno.",
      syncFailed: "Sinkronizacija nije uspjela.",
      disconnect: "Odspoji",
      disconnectTitle: "Odspojiti Google kalendar?",
      disconnectDescription:
        "Kalendar „inKarma CRM“ bit će uklonjen s Google računa, sa svim događajima. Termini u CRM-u ostaju gdje jesu.",
      disconnectConfirm: "Odspoji Google",
      disconnected: "Google kalendar je odspojen",
      disconnectedDescription: "Kalendar „inKarma CRM“ uklonjen je s Google računa.",
      icsHint:
        "Ako je poveznica kalendara ispod već dodana u Google, ukloni je da termini ne bi bili dvaput.",
      notice: {
        annullato:
          "Povezivanje je otkazano: nijedan račun nije povezan. Možeš pokušati ponovno kad želiš.",
        sessione:
          "Povezivanje je isteklo ili nije valjano (zahtjev traje 10 minuta). Pokušaj ponovno iz „Poveži Google kalendar”.",
        scope_mancante:
          "Dopuštenje za kalendar nije odobreno: pokušaj ponovno i ostavi oznaku uz Google kalendar.",
        scambio_fallito:
          "Google nije dovršio povezivanje. Pokušaj ponovno za nekoliko trenutaka; ako se opet dogodi, obavijesti administratora.",
        email_mancante:
          "Google nije poslao e-mail adresu računa. Pokušaj ponovno: odaberi račun i odobri pristup e-mailu.",
        non_configurato: "Google kalendar nije postavljen na ovom CRM-u: zatraži od administratora.",
      },
    },
    reminder: {
      none: "Nijedan",
      timed10: "10 minuta prije",
      timed30: "30 minuta prije",
      timed60: "1 sat prije",
      timed120: "2 sata prije",
      timed1440: "1 dan prije",
      timedMinutes: "{min} minuta prije",
      allDay900: "U 9 sati dan prije",
      allDay360: "U 18 sati dan prije",
      allDay2340: "2 dana prije u 9 sati",
      allDayMinutes: "{min} minuta prije ponoći",
    },
    ics: {
      title: "Poveznica za pretplatu",
      copyFailed: "Kopiranje nije uspjelo: označi poveznicu i kopiraj je ručno",
      copiedLive: "Poveznica kopirana",
      newLink: "Nova poveznica je stvorena",
      newLinkDescription: "Ažuriraj pretplatu u svojim kalendarima.",
      googleLabel: "Google Calendar",
      googleHow:
        "(s računala): Drugi kalendari → + → Iz URL-a, zalijepi poveznicu. Google je ažurira svakih nekoliko sati.",
      appleLabel: "iPhone ili Mac",
      openLink: "otvori poveznicu u Kalendaru",
      appleOr:
        "ili Postavke → Kalendar → Računi → Dodaj račun → Drugo → Dodaj pretplaćeni kalendar.",
      regenerate: "Stvori novu poveznicu",
      regenerateTitle: "Stvoriti novu poveznicu?",
      regenerateDescription:
        "Učini to ako je poveznica dospjela u pogrešne ruke. Nakon toga ćeš se morati ponovno pretplatiti u svojim kalendarima.",
      regenerateWarning:
        "Trenutačna poveznica odmah prestaje raditi: pretplaćeni kalendari se više neće ažurirati.",
      regenerateConfirm: "Stvori novu",
    },
  },
);
