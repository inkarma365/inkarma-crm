// Namespace files-browser: the file browser screen (archive tabs, path, toolbar, selection bar,
// states, list of entries) and the messages of a failed folder listing.
import { defineMessages, plural } from "../define.ts";

const it = {
  toast: {
    noUpload: "Qui non si può caricare: l'archivio non è raggiungibile",
    bigFile: "File grande sul disco del server",
    bigFileHint: "Lo spazio sul server è poco: per i file grandi usa Hetzner.",
  },
  tabs: {
    label: "Archivio",
    notConfigured: "Non configurato",
  },
  disk: {
    low: "Spazio quasi esaurito sul disco del server. Il disco del server ha poco spazio: i file grandi caricali su Hetzner Storage Box.",
    notice: "Il disco del server ha poco spazio: i file grandi caricali su Hetzner Storage Box.",
  },
  path: {
    nav: "Percorso",
  },
  toolbar: {
    upload: "Carica",
    newFolder: "Nuova cartella",
    refresh: "Aggiorna l'elenco",
  },
  space: {
    used: "{size} usati",
    free: "{size} liberi",
  },
  guard: {
    title: "Caricamento in corso",
    description: "Se esci ora, i file che si stanno caricando andranno persi.",
  },
  drop: {
    overlay: "Rilascia qui per caricare in «{name}»",
  },
  selection: {
    region: "Azioni sulla selezione",
    selected: plural({ one: "{count} elemento selezionati", other: "{count} elementi selezionati" }),
    download: "Scarica",
    downloadZip: "Scarica come ZIP",
    zipCount: plural({ one: "Scarica {count} elemento (ZIP)", other: "Scarica {count} elementi (ZIP)" }),
    share: "Condividi",
    move: "Sposta",
    remove: "Elimina",
    clear: "Deseleziona tutto",
  },
  state: {
    notConfiguredTitle: "Archivio non configurato",
    notConfiguredText: "Chiedi all'amministratore di collegare Hetzner Storage Box: servono indirizzo, utente e password nel file di configurazione del server.",
    retry: "Riprova",
    backToRoot: "Torna alla cartella principale",
    emptyFolder: "Questa cartella è vuota",
    emptyRoot: "Nessun file ancora",
    emptyText: "Trascina qui i file oppure usa «Carica». Per i file grandi o da mandare ai clienti puoi anche creare un «Nuovo trasferimento».",
    uploadFile: "Carica file",
  },
  summary: {
    pair: "{folders} e {files}",
  },
  skeleton: {
    label: "Caricamento dell'elenco",
    loading: "Carico l'elenco…",
  },
  list: {
    ariaFiles: "File e cartelle",
    selectAll: "Seleziona tutto",
    selectOne: "Seleziona {name}",
    menuOf: "Azioni per {name}",
    zip: "Scarica come ZIP",
    download: "Scarica",
    share: "Condividi",
    rename: "Rinomina",
    move: "Sposta",
    remove: "Elimina",
    name: "Nome",
    size: "Dimensione",
    modified: "Modificato",
    actions: "Azioni",
    ascending: ", in ordine crescente",
    descending: ", in ordine decrescente",
    sortBy: ", ordina",
  },
  listing: {
    session: "Sessione scaduta: accedi di nuovo",
    notFound: "Cartella non trovata",
    unreachable: "{storage} non raggiungibile: riprova più tardi",
    fallbackStorage: "L'archivio",
    generic: "Non riesco a leggere l'elenco dei file. Riprova.",
  },
} as const;

export default defineMessages("files-browser", it, {
  toast: {
    noUpload: "Ovdje se ne može prenijeti: arhiv nije dostupan",
    bigFile: "Velika datoteka na disku poslužitelja",
    bigFileHint: "Na poslužitelju je malo prostora: velike datoteke prenesi na Hetzner.",
  },
  tabs: {
    label: "Arhiv",
    notConfigured: "Nije postavljeno",
  },
  disk: {
    low: "Prostor na disku poslužitelja gotovo je iscrpljen. Disk poslužitelja ima malo prostora: velike datoteke prenesi na Hetzner Storage Box.",
    notice: "Disk poslužitelja ima malo prostora: velike datoteke prenesi na Hetzner Storage Box.",
  },
  path: {
    nav: "Putanja",
  },
  toolbar: {
    upload: "Prenesi",
    newFolder: "Nova mapa",
    refresh: "Osvježi popis",
  },
  space: {
    used: "{size} zauzeto",
    free: "{size} slobodno",
  },
  guard: {
    title: "Prijenos u tijeku",
    description: "Ako sada izađeš, datoteke koje se prenose bit će izgubljene.",
  },
  drop: {
    overlay: "Ispusti ovdje za prijenos u «{name}»",
  },
  selection: {
    region: "Radnje za odabir",
    selected: plural({
      one: "{count} stavka odabrana",
      few: "{count} stavke odabrane",
      other: "{count} stavki odabrano",
    }),
    download: "Preuzmi",
    downloadZip: "Preuzmi kao ZIP",
    zipCount: plural({
      one: "Preuzmi {count} stavku (ZIP)",
      few: "Preuzmi {count} stavke (ZIP)",
      other: "Preuzmi {count} stavki (ZIP)",
    }),
    share: "Podijeli",
    move: "Premjesti",
    remove: "Izbriši",
    clear: "Poništi odabir",
  },
  state: {
    notConfiguredTitle: "Arhiv nije postavljen",
    notConfiguredText: "Zatraži od administratora da poveže Hetzner Storage Box: potrebni su adresa, korisnik i lozinka u konfiguracijskoj datoteci poslužitelja.",
    retry: "Pokušaj ponovno",
    backToRoot: "Vrati se u glavnu mapu",
    emptyFolder: "Ova mapa je prazna",
    emptyRoot: "Još nema datoteka",
    emptyText: "Povuci ovdje datoteke ili upotrijebi «Prenesi». Za velike datoteke ili datoteke za klijente možeš stvoriti i «Novi prijenos».",
    uploadFile: "Prenesi datoteku",
  },
  summary: {
    pair: "{folders} i {files}",
  },
  skeleton: {
    label: "Učitavanje popisa",
    loading: "Učitavam popis…",
  },
  list: {
    ariaFiles: "Datoteke i mape",
    selectAll: "Odaberi sve",
    selectOne: "Odaberi {name}",
    menuOf: "Radnje za {name}",
    zip: "Preuzmi kao ZIP",
    download: "Preuzmi",
    share: "Podijeli",
    rename: "Preimenuj",
    move: "Premjesti",
    remove: "Izbriši",
    name: "Naziv",
    size: "Veličina",
    modified: "Izmijenjeno",
    actions: "Radnje",
    ascending: ", rastuće",
    descending: ", padajuće",
    sortBy: ", poredaj",
  },
  listing: {
    session: "Sesija je istekla: prijavi se ponovno",
    notFound: "Mapa nije pronađena",
    unreachable: "{storage} nije dostupan: pokušaj ponovno kasnije",
    fallbackStorage: "Arhiv",
    generic: "Ne mogu pročitati popis datoteka. Pokušaj ponovno.",
  },
});
