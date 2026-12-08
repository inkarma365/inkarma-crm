# Posta — interfaccia ed esperienza

Riferimento visivo: [mockup.html](mockup.html) (aprire nel browser; tema chiaro e scuro con
`prefers-color-scheme`). Il mockup è un riferimento di gerarchia, spaziature e linguaggio visivo, non
codice da copiare: i componenti si costruiscono con Tailwind + shadcn del CRM.

## Soggetto, pubblico, compito

- **Soggetto:** il banco di smistamento della posta di una web agency: più di 10 caselle, ognuna con
  uno scopo, e un assistente che legge tutto e prepara le risposte.
- **Pubblico:** il titolare e gli operatori, molte ore al giorno, su desktop largo e su telefono.
- **Compito principale:** capire in pochi secondi cosa conta, approvare (o correggere) le risposte
  preparate dall'assistente, togliere il rumore.

## Piano visivo

### Colore

Il modulo vive dentro il CRM: usa i suoi token (neutri shadcn, Geist, `--brand`). Aggiunge un
significato preciso a pochi colori:

| nome | valore (chiaro / scuro) | significato, e solo quello |
| --- | --- | --- |
| Inchiostro dell'assistente | `--brand` oklch(0.52 0.095 195) / oklch(0.62 0.1 195) | tutto ciò che ha scritto l'AI o che aspetta la tua approvazione: bozze, riassunti, il bottone «Approva e invia» |
| Urgente | `--mail-urgent` oklch(0.58 0.2 27) / oklch(0.68 0.18 27) | filetto di priorità 3 |
| Importante | `--mail-important` oklch(0.72 0.15 70) / oklch(0.78 0.14 75) | filetto di priorità 2 |
| Carta | `--letter` = `--card` | superficie della lettera (lettura in testo e scrittura) |
| Francobolli | `MAILBOX_COLORS` (sotto) | identità di ogni casella |

`MAILBOX_COLORS` (`src/domain/mail/colors.ts`): dieci tinte alla stessa luminosità, chiave → classe
statica (Tailwind tiene solo stringhe intere):
`indaco` oklch(0.55 0.15 270) · `prugna` oklch(0.52 0.14 330) · `rosa` oklch(0.6 0.16 10) ·
`ruggine` oklch(0.58 0.14 45) · `ocra` oklch(0.68 0.13 85) · `oliva` oklch(0.6 0.11 120) ·
`muschio` oklch(0.55 0.11 155) · `mare` oklch(0.55 0.1 220) · `ardesia` oklch(0.5 0.03 250) ·
`terra` oklch(0.5 0.07 60). In scuro +0.1 di luminosità. Testo sul francobollo: bianco (contrasto
verificato ≥ 4.5:1 sulle tinte chiare; `ocra` e `oliva` usano testo `oklch(0.2 0 0)`).

Mai il colore da solo: la priorità ha anche un'icona e una parola per i lettori di schermo, la
casella ha anche il monogramma e il nome nel tooltip/`aria-label`.

### Tipografia

- **Geist** (già nel CRM) per tutta l'interfaccia. Lista densa: 13 px mittente/oggetto, 12 px
  anteprima e ora; intestazione del lettore: oggetto 20 px semibold, tracking −0.01em.
- **Literata** (Google Fonts, `next/font/google`, variabile `--font-letter`, caricata solo dal layout
  di `/posta`) per **le lettere**: corpo delle email in testo semplice, bozze, composer. 16 px,
  interlinea 1.65, misura massima 68ch. Ciò che verrà spedito ha l'aspetto di una lettera; il resto è
  strumento. L'HTML delle email conserva i suoi stili.

### Il segno distintivo: il francobollo e la striscia perforata

- Ogni casella ha un **francobollo**: quadrato con bordo dentellato (maschera CSS con fori sul bordo),
  colore della casella, monogramma (es. «Am», «Sp», «Dn» — iniziale maiuscola + minuscola, mai tutto
  maiuscolo). 28 px nella colonna delle caselle, 14 px nelle righe della posta unificata, 20 px nel
  lettore e nel campo «Da».
- La bozza dell'assistente termina con una **striscia perforata** (riga tratteggiata tipo «strappa
  qui», poi la barra azioni): è l'unico elemento forte della schermata e contiene «Approva e invia».
- Un solo momento di movimento: all'approvazione la striscia si «timbra» (timbro circolare con l'ora
  che appare con scala 1.06 → 1 in 180 ms) e parte la barra del conto alla rovescia «Invio tra 10 s —
  Annulla». Con `prefers-reduced-motion` niente scala, solo testo.

### Struttura

```
desktop ≥ 1280 px
┌──┬───────────────┬────────────────────────┬──────────────────────────────────────┐
│CRM│ Caselle       │ Lista                  │ Lettore                              │
│ic.│ 248 px        │ 400 px (ridimensionab.)│ flessibile, lettera max 68ch         │
│on.│ ─ Viste       │ [Cerca……………] [filtri]  │ Oggetto                              │
│   │  Tutte  128   │ ▌◼ Rossi Arred.   9:41 │ ◼ Mario Rossi <…>  → Commerciale     │
│   │  Da approvare3│ ▌  Preventivo e-comm.. │ ┌ Assistente ────────────────────┐  │
│   │  Importanti  5│ ▌  Chiede un preventivo│ │ Chiede preventivo e-commerce,   │  │
│   │  Da rispondere│ ─────────────────────── │ │ consegna entro marzo. Importante│  │
│   │  …            │  ◼ Aruba     ieri      │ └ perché: cliente con 2 progetti ┘  │
│   │ ─ Caselle     │    Rinnovo dominio …   │  corpo dell'email                    │
│   │  ◼ Amministr. │                        │  ┌ Bozza dell'assistente ─────────┐ │
│   │  ◼ Supporto   │                        │  │ Gentile sig. Rossi, …           │ │
│   │  ◼ Commerciale│                        │  │ Da verificare: prezzo           │ │
│   │  …            │                        │  ├ ✂ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┤ │
│   │ ─ Iscrizioni  │                        │  │ [Approva e invia] Modifica …    │ │
│   │ ─ Impostazioni│                        │  └─────────────────────────────────┘ │
└──┴───────────────┴────────────────────────┴──────────────────────────────────────┘
```

- **Pagina a tutta larghezza:** `/posta` esce dal contenitore `max-w-6xl` del layout `(app)` (un
  componente client nel layout sceglie le classi del `<main>` in base al percorso; per `/posta/**`:
  niente max-width né padding, altezza `100dvh − 3.5rem`, overflow nascosto, ogni colonna scorre da
  sola). Le pagine `/posta/impostazioni/**` e `/posta/iscrizioni` tornano al layout normale.
- 1024–1279 px: colonna caselle compressa a 64 px (solo francobolli e icone, tooltip), lista 360 px.
- 768–1023 px: caselle in un `Sheet` dal bottone in alto a sinistra; lista e lettore affiancati.
- < 768 px: una colonna alla volta. Lista → tocco → lettore a schermo intero con «Indietro»; azioni
  in una barra in basso sopra la `BottomNav`; scorrimento della riga a sinistra = archivia, a destra =
  letto/non letto (con bottoni equivalenti, lo swipe non è l'unico modo). Composer a pagina intera.
- Allineamento: tutto a sinistra; numeri (contatori, ore) allineati a destra con `tabular-nums`.

### Principi

1. **L'inchiostro dell'assistente ha un solo significato.** Teal = scritto dall'AI o in attesa della
   tua approvazione. Niente icone «scintille», niente gradienti: l'AI si riconosce dal colore e dalle
   parole «Assistente», «Bozza dell'assistente».
2. **Ogni casella porta il suo francobollo.** Nella posta unificata si capisce da dove arriva
   un'email senza leggere l'indirizzo.
3. **Densa nella lista, calma nella lettera.** Righe compatte con filetti, nessuna card; la lettera
   ha aria, serif, misura corta.
4. **Una sola cosa forte per schermata:** la striscia «Approva e invia». Tutto il resto è quieto.
5. **L'AI propone, tu decidi.** Ogni scelta dell'AI mostra il suo «perché» e si corregge in un clic;
   la correzione insegna.

### Revisione del piano contro il brief

- Primo istinto: badge colorati per ogni categoria in ogni riga e una colonna «AI insights» con card.
  È il kit SaaS generico e rende la lista rumorosa. **Cambiato:** nella riga solo il filetto di
  priorità, il francobollo e, se attivo, una riga di riassunto in inchiostro teal; la categoria è una
  parola grigia accanto all'ora, il dettaglio sta nel lettore.
- Secondo istinto: icona scintilla e gradiente viola per l'AI. È il segno più riconoscibile dei
  prodotti generati. **Cambiato:** il teal esistente del CRM, con significato fisso.
- Terzo: un serif per tutto il modulo per «fare lettera». Rende lenta l'interfaccia. **Cambiato:** il
  serif solo dove c'è una lettera.

## Schermate

### 1. Posta (`/posta`, `/posta/vista/<vista>`, `/posta/casella/<id>[/<cartella>]`, `?m=<id>&q=…`)

**Colonna caselle**
- In alto «Scrivi» (bottone primario neutro, non teal: scrivere non è un'azione dell'AI).
- Viste, ognuna con contatore: Tutte le caselle (non lette), **Da approvare** (teal, numero bozze),
  Importanti, Da rispondere, In attesa di risposta, Con stella, Rimandate, Newsletter, Spam sospetto.
- Caselle: francobollo + nome + non lette; stato di errore con un punto rosso e tooltip «Password
  rifiutata dal server — Apri impostazioni». Espandendo una casella: le sue cartelle (albero), con
  Arrivo, Inviata, Bozze, Archivio, Spam, Cestino prima e in quest'ordine, poi le altre.
- In fondo: «Iscrizioni», «Impostazioni» (solo admin).

**Lista**
- Barra: ricerca (operatori `da:`, `a:`, `oggetto:`, `ha:allegati`, `è:nonletta`, `è:stella`,
  `categoria:`, `prima:2026-11-01`, `dopo:`), menu filtri (non lette, con allegati, categoria,
  casella), ordinamento (data, importanza). Selezione multipla: casella di controllo che appare al
  passaggio o con `x`; Maiusc+clic per intervalli; barra azioni multiple al posto della ricerca.
- Riga (altezza 76 px con riassunto, 60 px senza): filetto sinistro 3 px (priorità), francobollo
  (solo nelle viste multi-casella), mittente (semibold se non letta, con punto blu «non letta»),
  ora relativa compatta (`9:41`, `ieri`, `lun`, `3 dic`), riga 2 oggetto + anteprima grigia, riga 3
  riassunto AI in teal (se `showSummaries`). A destra icone piccole: graffetta, stella, «Bozza
  pronta» (pallino teal + testo `sr-only`), numero messaggi del thread. Le righe sono thread
  (ultimo messaggio in alto) nelle viste; nelle cartelle anche.
- Paginazione infinita a blocchi di 50; nuovi messaggi in tempo reale compaiono in cima con un
  piccolo avviso «3 nuove» se l'utente ha scrollato.
- Vuoti: «Nessuna email da leggere. Le bozze da approvare sono in Da approvare.»; ricerca senza
  risultati: «Nessuna email per "…" — prova senza filtri».

**Lettore**
- Barra azioni: Rispondi, Rispondi a tutti, Inoltra, Archivia, Elimina, Sposta (menu cartelle), Spam,
  Rimanda (oggi 18:00, domani 9:00, lunedì 9:00, scegli…), Stella, Altro (non letta, scarica .eml,
  mostra intestazioni, stampa, crea attività, nuovo progetto, collega cliente).
- Intestazione: oggetto; mittente con avatar a iniziali, indirizzo, freccia → francobollo e nome
  della casella che ha ricevuto; destinatari piegati («a me e altri 2»); data completa al passaggio.
- Avvisi sopra il corpo (uno alla volta, il più grave): phishing («Questo messaggio potrebbe essere
  una truffa: il mittente non è verificato. Non aprire link né allegati.»), spam spostato («Spostato
  in Spam dall'assistente — Non è spam»), immagini bloccate («Immagini esterne nascoste per privacy —
  Mostra immagini · Sempre da questo mittente»).
- **Riquadro dell'assistente** (fondo teal al 6 %, filetto sinistro teal, niente card con ombra):
  riassunto, punti chiave, scadenza se c'è, «Importante · perché: …», azione suggerita come bottone
  («Prepara risposta», «Disiscriviti», «Archivia»). Menu «Correggi»: categoria, importanza, spam/non
  spam (registra la correzione). Stato in corso: «L'assistente sta leggendo…» con skeleton; errore:
  «Smistamento non riuscito — Riprova».
- Corpo: HTML in iframe che si adatta in altezza, fondo bianco anche in tema scuro (le email sono
  progettate su bianco) dentro una cornice con bordo; testo semplice in Literata.
- Thread: messaggi precedenti piegati in righe (mittente, anteprima, data), apribili; l'ultimo aperto.
- Allegati: riga di «pillole» con icona per tipo, nome, dimensione; menu: Apri, Scarica, Salva nei
  File, Aggiungi ai documenti del cliente.
- **Colonna contesto** (≥ 1536 px a destra del lettore, altrimenti sezione piegabile sotto
  l'intestazione): scheda cliente del CRM (o «Crea cliente»), progetti aperti, domini e rinnovi,
  email recenti con questo mittente.
- **Bozza dell'assistente** in fondo al thread (vedi schermata 3), oppure bottone «Prepara risposta
  con l'assistente».

### 2. Prepara risposta (popover/pannello sotto il thread)

- Campo «Indicazioni per l'assistente» (textarea, 3 righe, placeholder «Es. accetta, proponi una
  chiamata giovedì mattina, ricorda che il prezzo include l'hosting il primo anno»).
- Scorciatoie (chip che aggiungono una riga alle indicazioni): Accetta · Declina con gentilezza ·
  Chiedi più dettagli · Proponi una chiamata · Invia il preventivo · Conferma ricezione.
- Tono: Come da casella / Formale / Cordiale / Sintetico. Tipo: Rispondi / Rispondi a tutti.
- Riga piccola: «Modello: Gemini 4 Hydrogen · Knowledge base: 4 documenti · Skill: Preventivi,
  Domini» (cambiabili per questa bozza con un menu).
- «Scrivi la bozza» (teal). Durante la generazione: passi in grigio («Leggo la knowledge base…»,
  «Carico la skill Preventivi…», «Scrivo…») poi il testo che compare nella lettera; «Interrompi».
  Shortcut ⌘/Ctrl+Enter.

### 3. Bozza dell'assistente / composer

- Superficie lettera (Literata): Da (francobollo + casella), A, Cc/Ccn (apribili), Oggetto, corpo
  modificabile, firma della casella in grigio sotto il corpo (non modificabile qui), citazione piegata.
- Sopra il corpo, se ci sono: **Da verificare** (elenco `aiNotes` con casella di controllo per
  ognuna; non bloccano l'invio, ma il bottone dice «Approva e invia (2 da verificare)» finché non
  sono spuntate).
- Etichetta «Bozza dell'assistente · Gemini 4 Hydrogen · 0,4 cent» in teal piccolo; diventa «Bozza
  modificata da te» appena si modifica.
- Revisione rapida: Più breve · Più formale · Più cordiale · In inglese · Riscrivi con indicazioni…
  · Annulla l'ultima modifica dell'assistente.
- **Striscia perforata** in fondo: «Approva e invia» (teal, grande, ⌘/Ctrl+Enter) · menu freccia
  «Invia più tardi…» · «Salva bozza» · «Scarta» (conferma). Dopo l'approvazione: timbro + «Invio tra
  10 s · Annulla» (barra che si svuota, `aria-live="polite"`); poi «Inviata alle 10:42 · Vedi in
  Inviata».
- Errore di invio: banner rosso nella striscia «Il server SMTP ha rifiutato l'invio: … — Riprova».
- Composer nuovo (Scrivi) su desktop: pannello ancorato in basso a destra (560×640, ridimensionabile,
  minimizzabile, fino a 2 aperti); su mobile pagina intera `/posta/scrivi`.

### 4. Da approvare (`/posta/approvare`) — la scrivania

- La schermata del lavoro quotidiano: una coda di bozze, una alla volta, a due colonne: a sinistra
  l'email originale compatta (mittente, francobollo, riassunto, corpo piegato a 12 righe), a destra la
  bozza (lettera, modificabile) con la striscia perforata.
- In alto: «3 bozze da approvare» + filtri per casella; avanzamento «1 di 3».
- Tasti: `j`/`k` bozza successiva/precedente, `e` modifica, ⌘/Ctrl+Enter approva e invia,
  `r` riscrivi con indicazioni, `Canc` scarta. Dopo l'approvazione passa alla successiva.
- Vuoto: «Nessuna bozza da approvare. L'assistente prepara le risposte alle email importanti appena
  arrivano.»

### 5. Iscrizioni (`/posta/iscrizioni`, layout normale)

- In testa la frase che conta: «18 mittenti ti hanno scritto 412 email negli ultimi 90 giorni. Non ne
  apri 11.» con il bottone «Rivedi le 11» (seleziona i suggeriti).
- Tabella: casella (francobollo), mittente, email 30 g / 90 g, lette (barra piccola + %), ultima,
  metodo («Un clic», «Via email», «Sul sito»), stato, azioni (Disiscrivi, menu: e archivia tutte, e
  elimina tutte, Blocca, Tieni). Filtri: casella, stato, solo suggeriti.
- Ogni azione mostra il suo esito nella riga («Disiscritto alle 10:42», «Email di disiscrizione
  inviata», «Completa sul sito — Fatto / Non riuscito»).
- Mobile: righe impilate con le stesse azioni.

### 6. Impostazioni (`/posta/impostazioni/**`, solo admin, layout normale con sotto-menu come
`/impostazioni`)

- **Caselle:** elenco con francobollo, stato di sincronizzazione, ultima sincronizzazione, «Aggiungi
  casella». Procedura in 3 passi: (1) Indirizzo e password — con preset «Mailcow (inKarma)» che
  precompila host e porte da un'impostazione `mail.presetHost` vuota di default, «Gmail», «Altro»;
  (2) Server — host/porte/sicurezza con «Prova connessione» che verifica IMAP e SMTP separatamente e
  dice cosa non va; (3) Identità e scopo — nome, colore (10 francobolli), monogramma, nome mittente,
  firma, **scopo** (con esempio: «Riceve fatture fornitori e richieste di pagamento dei clienti.
  Rispondere solo per conferme di pagamento o richieste di documenti.»), utenti con accesso.
  Scheda casella: Generale · Server · Assistente (modello bozze, modello smistamento, bozze
  automatiche, spam, tono, lingua, knowledge base assegnata, skill con modalità «Sempre» / «Quando
  serve») · Notifiche · Cartelle (sincronizza sì/no) · Zona pericolosa (disattiva, elimina dal CRM
  — non tocca il server).
- **Assistente AI:** stato della chiave («Chiave OpenRouter configurata sul server» / «Manca
  OPENROUTER_API_KEY nel file .env»), modelli predefiniti con selettore (ricerca, prezzo, contesto,
  «consigliato per le bozze»), budget mensile con barra della spesa, istruzioni di base modificabili,
  tabella costi per casella e tipo, ultimi run, «Prova un modello su un'email».
- **Knowledge base:** elenco documenti (titolo, ambito «Tutte le caselle» o francobolli, dimensione in
  caratteri e stima token, aggiornato il); editor markdown a due colonne (testo / anteprima),
  carica `.md`/`.txt`; avviso fisso «L'assistente legge questi documenti prima di ogni bozza. Non
  inserire password o dati riservati.»; misuratore totale per casella («Amministrazione: 38 000
  caratteri, circa 9 500 token»).
- **Skill:** elenco (nome, descrizione, caselle che la usano, versione); «Carica skill» (`SKILL.md` o
  `.zip` con `SKILL.md` + file di riferimento) con anteprima di frontmatter e file prima di salvare;
  «Scrivi skill» (editor come la knowledge base); assegnazione alle caselle con modalità.
- **Regole:** elenco ordinabile (trascina), «Quando [mittente contiene ▾] [….] e … allora [sposta in
  ▾] …», contatore «applicata 34 volte», «Applica ora alle email esistenti (12 corrispondenti)».

### Navigazione e scorciatoie globali

- Voce «Posta» in `MAIN_NAV` (icona `Mail`), seconda dopo «Oggi», con badge numerico (bozze da
  approvare + urgenti non lette) anche nella `BottomNav`.
- `?` apre l'elenco delle scorciatoie. `c` scrivi, `/` cerca, `j`/`k` su/giù, `o`/Invio apri,
  `u` torna alla lista, `e` archivia, `#` elimina, `s` stella, `r` rispondi, `a` rispondi a tutti,
  `f` inoltra, `i` prepara risposta con l'assistente, `!` spam, `g` poi `i` arrivo, `g` poi `a` da
  approvare. Mai attive mentre si scrive in un campo.
- Focus visibile ovunque; la lista è una `listbox` con `aria-activedescendant` o righe con
  roving tabindex; il lettore è una `region` con titolo; annunci `aria-live` per azioni e invii.

### Testi (tono)

Italiano semplice, frase breve, verbo attivo. L'azione mantiene lo stesso nome lungo il flusso:
«Approva e invia» → toast «Inviata». Errori che dicono cosa fare: «Password rifiutata dal server:
aggiornala in Impostazioni › Caselle». Niente «Ops», niente scuse.
