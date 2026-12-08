# Glossario italiano → croato e regole di stile

Vincolante per tutti i traduttori. Se un termine manca, scegli la forma più comune nel software croato (Gmail, Google
Calendar, Microsoft 365 in hrvatski), usala in modo coerente e aggiungila al tuo resoconto `docs/i18n/reports/<id>.md`
nella sezione «Termini nuovi»: il revisore R2-hr la porta qui.

## Decisioni W0-B (vincolanti)

- Preventivo e Offerta sono entrambi «Ponuda»; Proposta resta «Prijedlog».
- Carica resta «Prenesi» (mai «Učitaj» / «učitati»).
- Email si scrive sempre «e-mail» (etichetta «E-mail»).
- «Pratiche» diventa «Poslovi», mai «Predmeti».

## Regole di stile

1. **Croato standard** (hrvatski standardni jezik), ijekavica, alfabeto latino con **č ć đ š ž** sempre corretti: mai
   «c» al posto di «č/ć», mai «dj» al posto di «đ».
2. **Registro informale (ti)**, come l'italiano del CRM: «Unesi ime», «Odaberi datum». Pulsanti e voci di menu
   all'imperativo 2ª persona singolare o sostantivo breve: «Spremi», «Pošalji», «Odustani», «Postavke».
3. **Niente forme di genere riferite all'utente**: il croato concorda il participio passato col genere («Prijavio si se» /
   «Prijavila si se»). Riformula in forma impersonale o passiva: «Prijava uspješna», «Spremljeno», «Promjene su spremljene».
4. **Plurali**: tre forme. `one` per 1, 21, 31…; `few` per 2–4, 22–24…; `other` per 0, 5–20, 25–30… e i decimali.
   Esempi: 1 projekt / 2 projekta / 5 projekata; 1 klijent / 3 klijenta / 7 klijenata; 1 dan / 2 dana / 5 dana;
   1 poruka / 2 poruke / 5 poruka; 1 datoteka / 2 datoteke / 5 datoteka. `{count}` sempre presente in tutte le forme.
5. **Casi grammaticali con i segnaposto**: un `{nome}` non si declina. Costruisci la frase in modo che il segnaposto stia al
   nominativo o dopo un sostantivo che regge il caso: «Projekt {code} je dodijeljen» (non «Dodijeljen {code}-u»),
   «Klijent: {name}».
6. **Lunghezza**: il croato è ≈10–20% più lungo. Pulsanti ≤ 18 caratteri quando possibile; voci della barra in basso del
   telefono ≤ 10 caratteri (Danas, Pošta, Projekti, Kalendar). Se l'italiano è corto e il croato non entra, usa il
   sinonimo più breve, non l'abbreviazione oscura.
7. **Punteggiatura e tipografia**: mantieni la struttura dell'italiano. Le virgolette «…» dell'italiano diventano „…“ in
   croato. Date `8. 12. 2026.` e ore `10:00` le produce `Intl` (`hr-HR`): **mai** scriverle a mano nel catalogo.
   Separatore decimale virgola, migliaia punto, «1.234,50 €» (come l'italiano).
8. **Maiuscole**: solo la prima parola e i nomi propri («Nova poruka», non «Nova Poruka»).
9. **Non tradurre**: inKarma, CRM, Google, Gmail, IMAP, SMTP, PDF, ICS, URL, DNS, SSL, AI (si scrive «AI» anche in croato
   nell'interfaccia), OpenRouter, codici (`PRJ-2026-0001`), segnaposto `{x}`, nomi di variabili dei modelli `{{cliente}}`.
10. **Tono**: chiaro, pratico, senza burocratese; le frasi di aiuto spiegano cosa succede, come l'italiano.

## Glossario

### Generale e navigazione

| Italiano | Hrvatski | Note |
|---|---|---|
| Oggi | Danas | voce di menu |
| Posta | Pošta | |
| Progetti / Progetto | Projekti / Projekt | |
| Pratiche / Pratica (vecchio nome dei progetti) | Poslovi / Posao |
| Nuovo progetto | Novi projekt | |
| Calendario | Kalendar | |
| Clienti / Cliente | Klijenti / Klijent | |
| File | Datoteke | sezione; «file» singolo = datoteka |
| Domini / Dominio | Domene / Domena | |
| Servizi / Servizio | Usluge / Usluga | |
| Rinnovi / Rinnovo | Obnove / Obnova | |
| Da fare | Za obaviti | elenco attività |
| Attività (task) | Zadatak / Zadaci | |
| Promemoria | Podsjetnik | |
| Appuntamento | Termin | evento di calendario |
| Novità | Novosti | |
| Impostazioni | Postavke | |
| Profilo | Profil | |
| Assistenza | Podrška | modulo ticket |
| Ticket | Zahtjev | «ticket di assistenza» = zahtjev za podršku |
| Cerca | Pretraži | campo: «Pretraži…» |
| Accedi / Esci | Prijavi se / Odjavi se | pagina: «Prijava» |
| Utente / Utenti | Korisnik / Korisnici | |
| Amministratore | Administrator | ruolo |
| Operatore | Operater | ruolo |
| Lingua | Jezik | Italiano / Hrvatski non si traducono |
| Notifica | Obavijest | push e email al team |

### Azioni comuni

| Italiano | Hrvatski |
|---|---|
| Salva | Spremi |
| Annulla (pulsante dialogo) | Odustani |
| Annulla (annullare un invio/un evento) | Poništi / Otkaži (evento: Otkaži termin) |
| Elimina | Izbriši |
| Modifica | Uredi |
| Aggiungi | Dodaj |
| Crea | Stvori |
| Chiudi | Zatvori |
| Conferma | Potvrdi |
| Indietro / Avanti | Natrag / Dalje |
| Invia | Pošalji |
| Archivia / Ripristina | Arhiviraj / Vrati |
| Scarica / Carica | Preuzmi / Prenesi |
| Copia / Copiato | Kopiraj / Kopirano |
| Apri | Otvori |
| Riprova | Pokušaj ponovno |
| Mostra di più / di meno | Prikaži više / manje |
| Salvato | Spremljeno |
| Operazione non riuscita. Riprova tra poco. | Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka. |
| Caricamento… | Učitavanje… |
| Nessun risultato | Nema rezultata |

### Progetti e stati

| Italiano | Hrvatski |
|---|---|
| Stato | Status |
| Brief ricevuto | Brief zaprimljen |
| In analisi | U analizi |
| Proposta inviata | Prijedlog poslan |
| Approvato | Odobreno |
| Rifiutato | Odbijeno |
| In sviluppo | U izradi |
| In revisione | Na pregledu |
| Online / consegnato | Online / isporučeno |
| Chiuso | Zatvoreno |
| Annullato | Otkazano |
| Categoria / Categorie | Kategorija / Kategorije |
| Siti web | Web stranice |
| Marketing | Marketing |
| Automazione | Automatizacija |
| Scadenza (data limite) | Rok |
| Scadenza (di dominio, certificato) | Istek |
| Urgenza / Urgente | Hitnost / Hitno |
| Assegnato a / Assegnare | Dodijeljeno / Dodijeli |
| Codice | Šifra |
| Descrizione | Opis |
| Nota / Note | Bilješka / Bilješke |
| Cronologia | Povijest |
| Allegato | Privitak |
| Preventivo | Ponuda |
| Offerta | Ponuda |
| Importo | Iznos |
| Preventivo accettato / rifiutato | Ponuda prihvaćena / odbijena |
| Proposta | Prijedlog |
| Scheda progetto | Projektni list |
| Firma (atto) / Firmato | Potpis / Potpisano |
| Condizioni di servizio | Uvjeti usluge |
| Link per il cliente | Poveznica za klijenta |
| Progetto collegato | Povezani projekt |
| Fermo da {n} g | Bez promjene {n} d |

### Clienti

| Italiano | Hrvatski |
|---|---|
| Privato / Azienda | Privatna osoba / Tvrtka |
| Ragione sociale | Naziv tvrtke |
| Partita IVA | PDV broj (P. IVA) |
| Codice fiscale | Porezni broj (OIB/CF) |
| PEC / Codice SDI | PEC / SDI šifra (pojmovi talijanskog sustava: ne prevoditi kratice) |
| Indirizzo | Adresa |
| Telefono | Telefon |
| Documenti del cliente | Dokumenti klijenta |

### Posta e assistente

| Italiano | Hrvatski |
|---|---|
| Casella | Pretinac |
| Posta in arrivo | Pristigla pošta |
| Inviata | Poslano |
| Bozza / Bozze | Skica / Skice |
| Bozze e programmate | Skice i zakazano |
| Da approvare | Za odobrenje |
| Approva e invia | Odobri i pošalji |
| Programmata | Zakazano |
| Rispondi / Rispondi a tutti / Inoltra | Odgovori / Odgovori svima / Proslijedi |
| Inoltro (tipo di bozza) | Prosljeđivanje |
| Prova (invio di prova) | Test / testna poruka |
| Email | E-mail |
| Nuova email | Nova poruka |
| Oggetto | Predmet |
| Mittente / Destinatario | Pošiljatelj / Primatelj |
| Importanti | Važno |
| Da rispondere | Za odgovor |
| In attesa di risposta | Čeka odgovor |
| Con stella | Sa zvjezdicom |
| Rimandate / Rimanda | Odgođeno / Odgodi |
| Newsletter | Bilteni |
| Spam sospetto | Sumnjiva neželjena pošta |
| Spam / Phishing | Neželjena pošta / Phishing (krađa podataka) |
| Iscrizioni | Pretplate |
| Disiscriviti | Odjavi pretplatu |
| Blocca | Blokiraj |
| Regola / Regole | Pravilo / Pravila |
| Assistente (AI) | Asistent |
| Smistamento | Razvrstavanje |
| Riassunto | Sažetak |
| Azione suggerita | Predložena radnja |
| Priorità: urgente / importante / normale / bassa | Prioritet: hitno / važno / uobičajeno / nisko |
| Knowledge base | Baza znanja |
| Skill | Vještina (skill) |
| Correggi | Ispravi |
| Firma (email) | Potpis |
| Prova connessione | Testiraj vezu |

### File, calendario, server

| Italiano | Hrvatski |
|---|---|
| Cartella | Mapa |
| Condivisione / Condividi | Dijeljenje / Podijeli |
| Scaricati | Preuzeto |
| Spazio disponibile | Slobodan prostor |
| Giorno / Settimana / Mese | Dan / Tjedan / Mjesec |
| Tutto il giorno | Cijeli dan |
| Sincronizza | Sinkroniziraj |
| Stato server | Stanje poslužitelja |
| Server non raggiungibile | Poslužitelj nije dostupan |
| Certificato in scadenza | Certifikat uskoro istječe |
| Backup | Sigurnosna kopija |
