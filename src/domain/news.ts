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
    n: 19,
    date: "2026-12-19",
    title: "Meno email dallo stato dei servizi",
    items: [
      { title: "Niente più avvisi per i certificati in scadenza", text: "Quando il certificato di sicurezza di un servizio sta per scadere non arriva più nessuna email né notifica: la scadenza la vedi ancora nella pagina /health e nelle impostazioni dello stato dei servizi. Gli avvisi per un servizio che non risponde, o che torna a rispondere, restano come prima.", adminOnly: true },
    ],
  },
  {
    n: 18,
    date: "2026-12-19",
    title: "Il nuovo logo di inKarma",
    items: [
      { title: "Lo stesso logo del sito", text: "Il CRM ora mostra il logo di inkarma.it: nel menu a sinistra, nella barra in alto sul telefono, nella pagina di accesso e nella schermata che compare quando apri l'app installata sul telefono." },
      { title: "Anche per i clienti", text: "Le email ai clienti, i preventivi, i documenti PDF e le pagine che i clienti aprono dai link portano in alto il logo inKarma al posto del solo nome." },
      { title: "Dove cambiarlo", text: "Il logo per i clienti si cambia o si toglie da Impostazioni › Logo.", adminOnly: true },
    ],
  },
  {
    n: 17,
    date: "2026-12-19",
    title: "Domini anche senza cliente",
    items: [
      { title: "Il cliente non è più obbligatorio", text: "Quando aggiungi o modifichi un dominio puoi lasciare vuoto il cliente: per esempio per i domini dell'agenzia o per quelli che non hai ancora assegnato. Il dominio viene controllato lo stesso: scadenza, DNS e stato del sito come sempre." },
      { title: "Senza cliente nessun avviso", text: "Se il dominio non ha un cliente, nessuno riceve l'avviso di scadenza e l'interruttore «Email di promemoria al cliente» resta spento. Il dominio non compare nemmeno nella pagina «Rinnovi»: la sua scadenza la vedi nella pagina «Domini»." },
      { title: "Collegarlo dopo", text: "Puoi collegare un cliente quando vuoi con «Modifica» nella pagina del dominio, e poi accendere l'avviso se serve. Allo stesso modo puoi togliere il cliente da un dominio, purché nessun suo servizio sia collegato a quel dominio." },
    ],
  },
  {
    n: 16,
    date: "2026-12-19",
    title: "Note: i tuoi appunti sempre a portata di mano",
    items: [
      { title: "Nuova voce «Note»", text: "Nel menu c'è la voce «Note»: qui scrivi tutti i testi che vuoi tenere a portata di mano, per esempio risposte che usi spesso. Con «Nuova nota» dai un nome alla nota e scrivi il testo. Le tue note le vedi solo tu." },
      { title: "Anteprima e copia", text: "Passa il mouse su una nota per leggerla tutta senza aprirla, e premi «Copia» per copiarne il testo. Cliccando la nota la modifichi o la elimini; in alto puoi cercare tra le note per nome o per testo." },
    ],
  },
  {
    n: 15,
    date: "2026-12-08",
    title: "Agenti AI esterni: un agente può lavorare nel CRM con una chiave tutta sua",
    items: [
      { title: "Chiavi e account di servizio", text: "Nella nuova voce di Impostazioni dedicata agli agenti esterni crei un account di servizio (l'identità dell'agente, senza password) e generi una chiave per lui. La chiave si vede una sola volta: copiala subito. Ogni chiave ha una scadenza e puoi limitarla a certi indirizzi IP.", adminOnly: true },
      { title: "Permessi stretti e riducibili", text: "Scegli «Sola lettura», «Operativo» o i singoli permessi: quelli più delicati (contatto con i clienti, chiusura dei progetti, posta) si scelgono solo a mano e sono evidenziati. Dopo la creazione i permessi e i limiti giornalieri si possono solo ridurre; per allargarli serve una chiave nuova.", adminOnly: true },
      { title: "Registro, interruttore e revoca", text: "Il registro mostra ogni richiesta dell'agente, con filtri ed esportazione in CSV. Puoi revocare una chiave all'istante o spegnere tutto l'accesso esterno con un interruttore. Tutti gli amministratori ricevono un avviso quando una chiave viene creata, revocata o ridotta, e per modificarle serve aver fatto l'accesso da meno di 15 minuti.", adminOnly: true },
    ],
  },
  {
    n: 14,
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
    n: 13,
    date: "2026-12-08",
    title: "Il CRM parla anche croato",
    items: [
      { title: "Ognuno con la sua lingua", text: "Ogni account ha la sua lingua: italiano o croato. Menu, pagine, avvisi, notifiche e riassunti dell'assistente arrivano nella lingua che hai scelto, senza cambiare niente per gli altri colleghi." },
      { title: "Dove si cambia", text: "Apri il tuo «Profilo», sezione «Lingua»: scegli e premi «Salva lingua». Il cambio vale subito, su tutti i tuoi dispositivi." },
      { title: "Ai clienti si scrive in italiano", text: "Email, preventivi, documenti da firmare e pagine per i clienti restano in italiano, anche se chi li invia usa il croato. Restano come sono stati scritti anche i testi inseriti da voi: titoli, note, brief e messaggi." },
      { title: "Lingua dei nuovi account", text: "Impostazioni › Utenti: scegli la lingua quando crei un account. Puoi cambiarla in seguito dal menu accanto al nome. In Impostazioni › Categorie puoi dare anche il nome croato a categorie e servizi.", adminOnly: true },
    ],
  },
  {
    n: 12,
    date: "2026-12-08",
    title: "Assistenza: i clienti aprono richieste da una pagina dedicata e tu le gestisci in un posto solo",
    items: [
      { title: "Una pagina per chiedere aiuto", text: "I clienti aprono una richiesta da «/tickets» sul CRM, senza registrarsi: compilano il modulo, ricevono un'email e la confermano con un clic. Da quel momento seguono la richiesta su una pagina privata, dove leggono le risposte, scrivono, la chiudono, la riaprono e lasciano un voto." },
      { title: "Anche le email di supporto diventano richieste", text: "Le email che arrivano nella casella di supporto diventano richieste da sole, e le risposte dei clienti si agganciano alla richiesta giusta, sia che arrivino per email sia dal portale." },
      { title: "La scrivania «Assistenza»", text: "Nel menu c'è «Assistenza»: vedi le richieste da gestire, quelle in ritardo e le tue, assegni, cambi stato e priorità, scrivi note interne, usi le risposte pronte, unisci i doppioni e segni lo spam. Il tempo di risposta promesso conta solo negli orari di lavoro." },
      { title: "L'assistente smista e prepara la bozza", text: "L'assistente legge ogni richiesta, propone categoria, priorità e un riassunto, ti mostra le richieste simili già risolte e prepara una bozza di risposta. Non scrive mai al cliente da solo: la rispondi tu, e per qualche secondo puoi ancora annullare." },
      { title: "Nella scheda cliente e in «Oggi»", text: "Nella scheda del cliente trovi le sue richieste e in «Oggi» quelle che aspettano una tua risposta. Dalla ricerca puoi trovare una richiesta anche dal testo dei messaggi." },
      { title: "Attivazione e regole", text: "In Impostazioni › Assistenza scegli la casella di supporto, attivi il servizio e imposti categorie, assegnazioni automatiche, orari di lavoro, tempi di risposta, risposte pronte e mittenti bloccati. Il modulo ha protezioni contro i messaggi automatici.", adminOnly: true },
    ],
  },
  {
    n: 11,
    date: "2026-12-08",
    title: "Posta: tutte le caselle email in un posto, con l'assistente che prepara le risposte",
    items: [
      { title: "Tutte le caselle insieme", text: "Nel menu c'è «Posta»: leggi e scrivi da tutte le caselle dell'agenzia in un'unica pagina. Ogni casella ha un suo colore, a forma di francobollo, così capisci subito da dove arriva un'email e da quale stai rispondendo. Puoi anche guardare una casella alla volta." },
      { title: "L'assistente legge e mette in ordine", text: "Ogni email in arrivo viene letta dall'assistente: ti dice in una riga di cosa parla, quanto è importante (urgente, importante, normale, bassa) e se sembra spazzatura o un tentativo di truffa. Se sbaglia, correggilo con «Correggi»: la volta dopo se ne ricorda." },
      { title: "Bozze pronte, parte solo quello che approvi tu", text: "Per le email che chiedono una risposta l'assistente prepara una bozza, scritta seguendo le informazioni dell'agenzia e le tue indicazioni. Non invia mai niente da solo: la rileggi, la modifichi se vuoi e premi «Approva e invia». Per qualche secondo puoi ancora annullare." },
      { title: "Da approvare", text: "Nella vista «Da approvare» trovi una dopo l'altra tutte le bozze dell'assistente, con l'email originale accanto: approvi, modifichi o scarti in pochi tocchi. In «Bozze e programmate» ritrovi le email lasciate a metà e quelle in partenza." },
      { title: "Newsletter sotto controllo", text: "In «Iscrizioni» vedi le newsletter e le email pubblicitarie che arrivano, quante ne ricevi e quante ne apri. Con «Disiscrivi» ti togli dalla lista; con «Blocca» quelle email non entrano più nella posta in arrivo." },
      { title: "Viste comode", text: "Importanti, Da rispondere, In attesa di risposta, Con stella, Rimandate, Newsletter e Spam sospetto: ogni vista raccoglie le email di tutte le caselle a cui hai accesso. In «Oggi» vedi quante email ti aspettano." },
      { title: "Caselle, assistente e regole", text: "In Posta › Impostazioni aggiungi le caselle con una procedura guidata, scegli per ciascuna lo scopo, la firma, chi può vederla e quale modello di intelligenza artificiale usa. Carichi le informazioni dell'agenzia che l'assistente legge sempre prima di scrivere, le istruzioni particolari (skill) per ogni casella, le regole automatiche e il budget mensile dell'assistente.", adminOnly: true },
    ],
  },
  {
    n: 10,
    date: "2026-12-08",
    title: "Preventivo su carta intestata, con il logo, e sapere quando viene aperto",
    items: [
      { title: "Il preventivo ha un suo link", text: "Quando invii un preventivo, il cliente riceve un link dedicato: vede il preventivo su carta intestata, con il logo e i tuoi dati, e lo approva o lo rifiuta da lì. Se in seguito lo aggiorni, la versione vecchia resta leggibile e avvisa che è stata sostituita." },
      { title: "PDF allegato o solo link", text: "Quando invii il preventivo scegli «Link + PDF allegato» oppure «Solo link». Nella scheda del progetto trovi anche «Copia link» e «Scarica PDF» per mandarlo come preferisci, per esempio su WhatsApp." },
      { title: "Sai se l'hanno aperto", text: "Nella scheda del progetto vedi «Non ancora aperto» oppure quando e da quale telefono o computer il cliente ha aperto il preventivo. Alla prima apertura chi segue il progetto riceve una notifica (senza email), e nell'elenco compare un occhio accanto allo stato. Le tue visite e quelle dei programmi automatici non contano. L'apertura del PDF allegato non si può sapere: si vede solo quella del link." },
      { title: "Logo ufficiale", text: "In Impostazioni, nella sezione «Logo», carichi il logo dell'agenzia: compare su preventivi, schede progetto, email e pagine per i clienti.", adminOnly: true },
      { title: "Preventivi su misura", text: "In Impostazioni, nella sezione «Preventivi», scegli l'aliquota IVA (22% di solito), i giorni di validità e se il PDF viene allegato di solito. Gli importi che scrivi restano IVA esclusa: il preventivo mostra sempre imponibile, IVA e totale, e ai privati il prezzo con l'IVA inclusa. Il link non scade mai: la validità è solo scritta sul preventivo, e se il cliente approva dopo la scadenza ti avvisiamo.", adminOnly: true },
    ],
  },
  {
    n: 9,
    date: "2026-12-08",
    title: "Un solo elenco di progetti, con le categorie",
    items: [
      { title: "Progetti tutti insieme", text: "Non c'è più la divisione tra «Progetti web» e «Marketing»: nel menu trovi una sola voce, «Progetti». I vecchi link e i segnalibri continuano a funzionare." },
      { title: "Più categorie per progetto", text: "Ogni progetto può avere una o più categorie (Siti web, Marketing, AI, Automazione) e, se vuoi, dei servizi precisi come E-commerce o SEO. Nell'elenco filtri per categoria con un tocco e nel calendario vedi i colori delle categorie." },
      { title: "Codici nuovi", text: "I nuovi progetti hanno il codice PRJ-anno-numero. I codici già esistenti (WEB e MKT) restano com'erano." },
      { title: "Condizioni uniche", text: "Le condizioni di servizio sono un solo testo valido per tutti i progetti. Le firme già raccolte non cambiano." },
      { title: "Categorie e servizi su misura", text: "In Impostazioni, nella sezione «Categorie», aggiungi, rinomina, colora, riordina o archivia categorie e servizi. Nelle «Regole» scegli categoria e servizio per decidere a chi assegnare i nuovi progetti.", adminOnly: true },
    ],
  },
  {
    n: 8,
    date: "2026-12-08",
    title: "Link utili in fondo al menu",
    items: [
      { title: "Link rapidi", text: "In fondo al menu possono comparire dei link utili scelti dall'amministratore; si aprono in una nuova scheda." },
      { title: "Scegli i link", text: "In Impostazioni, nella sezione «Link», aggiungi un nome e un indirizzo, cambia l'ordine, rinomina o togli i link. Con «Solo amministratori» un link lo vedi solo tu e gli altri amministratori.", adminOnly: true },
    ],
  },
  {
    n: 7,
    date: "2026-12-08",
    title: "Gli appuntamenti arrivano nel Google Calendar del telefono",
    items: [
      { title: "Collega Google Calendar", text: "Nel tuo Profilo, nella sezione «Google Calendar», puoi collegare il tuo account Google. Il CRM crea un calendario «inKarma CRM» con gli appuntamenti assegnati a te, e il telefono ti avvisa con i suoi promemoria." },
      { title: "Le modifiche tornano nel CRM", text: "Se dal telefono sposti o rinomini un appuntamento di quel calendario, o ne crei uno nuovo, il CRM si aggiorna da solo entro un paio di minuti. Se lo cancelli, vieni tolto da quell'appuntamento; gli altri lo tengono. Se l'appuntamento è cambiato in tutti e due i posti, vale quello del CRM." },
      { title: "Scegli i promemoria", text: "Per gli appuntamenti con l'ora e per quelli di tutto il giorno scegli quanto prima vuoi essere avvisato, oppure nessun promemoria. C'è anche «Sincronizza ora» e «Scollega»." },
      { title: "Attenzione al link vecchio", text: "Se avevi aggiunto a Google Calendar il link del calendario dal Profilo, toglilo: altrimenti vedi ogni appuntamento due volte. Il link resta utile per il Calendario di Apple." },
      { title: "Configurazione", text: "Prima di poterlo usare va attivato una volta con le credenziali Google dell'agenzia (istruzioni nella guida di installazione). Finché non è attivo, nel Profilo compare «Non configurato».", adminOnly: true },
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
