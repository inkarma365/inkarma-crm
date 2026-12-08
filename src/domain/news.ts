/**
 * "Novità": what changed, told to the people who use the CRM. The technical changelog is
 * CHANGELOG.md. For every change a user can notice, add a release at the top with the next `n`
 * (never renumber or reuse one: it is what each account remembers as "already read").
 *
 * Write for someone who is not a developer: what they can do now, where, in everyday words.
 */

export type NewsRole = "admin" | "user";

export type NewsItem = {
  title: string;
  text: string;
  /** Settings and other things only an administrator can act on. */
  adminOnly?: boolean;
};

export type NewsRelease = {
  /** Strictly increasing release number. */
  n: number;
  /** `YYYY-MM-DD`. */
  date: string;
  title: string;
  items: NewsItem[];
};

/** Newest first. */
export const NEWS: readonly NewsRelease[] = [
  {
    n: 7,
    date: "2026-12-08",
    title: "Servizi aggiuntivi, pagamenti e solleciti",
    items: [
      { title: "Servizi aggiuntivi", text: "Nella scheda del cliente, dal menu di un servizio scegli «Aggiungi servizio aggiuntivo»: per esempio lo spazio in più di un hosting. Compare sotto il servizio principale, e con «Allinea alla scadenza del principale» scadono lo stesso giorno." },
      { title: "Registra rinnovo", text: "Il pulsante «Rinnovato» ora si chiama «Registra rinnovo»: indichi importo, metodo di pagamento e se è già stato pagato. Quello che resta da pagare è nella pagina «Rinnovi», alla voce «Da incassare», con il pulsante «Segna pagato»." },
      { title: "Stato di ogni servizio", text: "Accanto a ogni servizio vedi subito se è attivo, in scadenza, scaduto o da incassare, e come paga il cliente." },
      { title: "Avvisi su misura e solleciti", text: "Per ogni servizio puoi scegliere quanti giorni prima avvisare il cliente. Si possono anche accendere i solleciti: se un servizio scade e non viene registrato il rinnovo, il cliente riceve da solo un promemoria di pagamento." },
      { title: "I solleciti vanno accesi", text: "All'inizio sono spenti. Li accendi in Impostazioni, alla voce «Rinnovi e avvisi»: riguardano solo i servizi che scadono da quel giorno in poi. Nella stessa pagina scegli quando inviarli, ne scrivi il testo e inserisci le istruzioni di pagamento (per esempio l'IBAN) che compaiono nelle email.", adminOnly: true },
      { title: "Email inviate", text: "La nuova pagina «Email inviate» elenca le email automatiche del CRM: a chi sono andate, quando e se sono partite. Quelle non riuscite, senza allegati, si possono reinviare. Il testo di ogni email resta leggibile per 90 giorni. Le trovi anche nella scheda del cliente.", adminOnly: true },
    ],
  },
  {
    n: 6,
    date: "2026-12-06",
    title: "Pagina dello stato dei servizi più chiara",
    items: [
      { title: "Logo ufficiale inKarma", text: "Il logo e l'icona del CRM (scheda del browser, app installata, accesso) ora sono il marchio ufficiale inKarma." },
      { title: "Nuova grafica", text: "La pagina pubblica /health ha un aspetto nuovo: in alto una frase dice subito se tutto funziona, poi si vede in un solo riquadro come sono andati tutti i servizi nelle ultime 24 ore, e sotto i dettagli di ogni servizio." },
      { title: "Dati non recenti", text: "Se per un servizio i controlli sono fermi, la pagina non dice più che va tutto bene: segnala che alcuni servizi non hanno dati recenti." },
    ],
  },
  {
    n: 5,
    date: "2026-12-06",
    title: "Stato dei servizi inKarma",
    items: [
      { title: "Pagina pubblica sullo stato dei servizi", text: "All'indirizzo /health chiunque, anche senza accedere, vede se i servizi di inKarma (posta, cloud, hosting dei siti) funzionano: lo stato di ognuno, quanto sono stati disponibili nelle ultime 24 ore e negli ultimi 7 giorni, quando scadono i certificati e gli eventuali disservizi. Si aggiorna da sola ogni minuto. Dalla pagina di accesso c'è il piccolo link «health»." },
      { title: "Avvisi sui servizi", text: "Se un servizio smette di rispondere, o un certificato sta per scadere, chi è indicato riceve un avviso; un altro avviso arriva quando torna raggiungibile." },
      { title: "Stato servizi nelle impostazioni", text: "In Impostazioni, nella sezione dedicata allo stato dei servizi cosa controllare e con quali prove (sito web, porte della posta, nome di dominio), ogni quanti minuti e chi avvisare. Con «Prova ora» vedi subito l'esito, compresi i dettagli tecnici che la pagina pubblica non mostra.", adminOnly: true },
    ],
  },
  {
    n: 4,
    date: "2026-12-06",
    title: "Progetti ed email rinnovate",
    items: [
      { title: "Le pratiche diventano progetti", text: "Organizza il lavoro nelle linee web e marketing, segui le fasi, aggiungi la consegna prevista e il dominio collegato. La scheda progetto raccoglie i dettagli e le condizioni." },
      { title: "Email rinnovate", text: "Le email hanno una nuova grafica con il nome dell'azienda e un pulsante per accedere alle informazioni." },
      { title: "Anteprima e prova delle email", text: "In Impostazioni puoi vedere le email e inviare una prova al tuo indirizzo.", adminOnly: true },
    ],
  },
  {
    n: 3,
    date: "2026-12-06",
    title: "Domini, servizi, rinnovi, documenti e trasferimenti di file",
    items: [
      {
        title: "Domini dei clienti sotto controllo",
        text: "Nella nuova pagina «Domini» (nel menu) vedi tutti i domini dei clienti: quando sono stati registrati, quando scadono, dove sono registrati e chi gestisce il DNS. Il CRM legge questi dati da solo. Ogni 5 minuti controlla anche che il sito sia online e che non mostri errori (pagina non trovata, sito non disponibile…): se un sito non va, chi è indicato nelle impostazioni riceve un avviso. Puoi aggiungere un dominio dalla pagina Domini o dalla scheda del cliente.",
      },
      {
        title: "Servizi e costi di ogni cliente",
        text: "Nella scheda del cliente, il riquadro «Servizi e costi» raccoglie hosting, caselle email, spazio aggiuntivo e gli altri servizi: prezzo, ogni quanto si rinnova (mensile, trimestrale, annuale…) e la data del prossimo rinnovo, con il totale dell'anno. Quando il cliente ha pagato, premi «Rinnovato» e la data passa al periodo successivo.",
      },
      {
        title: "Rinnovi e promemoria automatici",
        text: "La pagina «Rinnovi» mostra cosa scade nei prossimi giorni e quanto si incassa. Un mese prima della scadenza il cliente riceve da solo un'email con l'elenco di cosa rinnovare e il totale. Nella scheda del cliente vedi le email partite e il prossimo promemoria; se un invio non riesce puoi riprovare.",
      },
      {
        title: "Documenti e preventivi del cliente",
        text: "Nella scheda del cliente puoi caricare preventivi, contratti, offerte e fatture (PDF, Word, Excel, immagini, fino a 15 MB), segnare l'importo e se il preventivo è stato accettato. In «Clienti» c'è anche il pulsante «Nuovo cliente».",
      },
      {
        title: "File e trasferimenti, come WeTransfer",
        text: "Nel menu «File e trasferimenti» trovi due archivi: lo spazio del CRM e lo spazio esterno Hetzner (meglio per i file grandi). Puoi caricare file anche molto grandi, creare cartelle, spostare, scaricare tutto in un unico file. Con «Condividi» o «Nuovo trasferimento» mandi i file per email con un link: scegli fino a quando resta valido, se proteggerlo con una password e se cancellare i file alla scadenza. Quando il destinatario scarica, ricevi una notifica.",
      },
      {
        title: "Scarica tutto in un solo file",
        text: "In «File e trasferimenti» il pulsante «Scarica tutto l'archivio» (o «Scarica la cartella», se sei dentro una cartella) mette tutto in un unico file compresso. Se selezioni più file o cartelle, «Scarica … elementi (ZIP)» li scarica insieme, senza limiti sul numero.",
      },
      {
        title: "Impostazioni dei promemoria e degli avvisi",
        text: "In Impostazioni › «Rinnovi e avvisi» scegli quanti giorni prima mandare i promemoria, a che ora, il testo dell'email (con anteprima e prova a te stesso) e chi riceve gli avvisi quando un sito non funziona.",
        adminOnly: true,
      },
    ],
  },
  {
    n: 2,
    date: "2026-12-05",
    title: "Email ai clienti e novità in evidenza",
    items: [
      {
        title: "Le email ai clienti ora partono",
        text: "Nel progetto vedi se il messaggio è stato inviato; se compare «errore», avvisa il cliente in un altro modo.",
      },
      {
        title: "Le novità, spiegate qui",
        text: "Quando cambia qualcosa, si apre questa finestra. Puoi rileggere tutto quando vuoi dal menu del tuo profilo (sul telefono è il cerchio con le tue iniziali, in alto a destra), alla voce «Novità».",
      },
    ],
  },
  {
    n: 1,
    date: "2026-12-04",
    title: "Lista «Da fare» e indirizzi",
    items: [
      {
        title: "Metti in ordine le cose da fare",
        text: "Nella pagina «Oggi» trascina le schede di «Da fare» nell'ordine che preferisci. L'ordine vale solo per te; con «Ordine automatico» torni a quello proposto dal CRM.",
      },
      {
        title: "Testi delle email",
        text: "In Impostazioni › Messaggi puoi cambiare i testi delle email e dei messaggi WhatsApp che partono verso i clienti.",
        adminOnly: true,
      },
      {
        title: "Indirizzi più ordinati",
        text: "L'indirizzo del cliente ha caselle separate per via, civico, CAP, città e provincia. Quelli scritti prima restano come sono.",
      },
    ],
  },
];

export const LATEST_NEWS = NEWS[0].n;

/** What this role can read, newest first. */
export function newsFor(role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return releases
    .map((r) => ({ ...r, items: r.items.filter((i) => role === "admin" || !i.adminOnly) }))
    .filter((r) => r.items.length > 0);
}

/** Releases newer than the last one the account has read (0: none yet). */
export function unseenNews(lastSeen: number, role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return newsFor(role, releases).filter((r) => r.n > lastSeen);
}
