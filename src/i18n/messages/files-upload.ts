// Namespace files-upload: the upload queue (progress rows, announcements for screen readers,
// failure messages) and the notice for folders that cannot be uploaded.
import { defineMessages, plural } from "../define.ts";

const it = {
  panel: {
    title: "Caricamenti",
    hideFinished: "Nascondi i completati",
    progressOf: "Avanzamento di {name}",
    cancelOf: "Annulla il caricamento di {name}",
    retryOf: "Riprova a caricare {name}",
    removeOf: "Togli {name} dall'elenco",
  },
  status: {
    waiting: "In attesa",
    retrying: "Connessione instabile: nuovo tentativo {attempt} di 3…",
    progress: "{sent} di {total}",
    eta: "mancano circa {eta}",
    done: "Caricato · {size}",
    cancelled: "Annullato",
    failed: "Caricamento non riuscito",
  },
  announce: {
    active: plural({ one: "Caricamento in corso: {count} file rimasti, {percent}%", other: "Caricamento in corso: {count} file rimasti, {percent}%" }),
    failed: plural({ one: "{count} caricamento non riuscito", other: "{count} caricamenti non riusciti" }),
    done: plural({ one: "Caricamento completato: {count} file", other: "Caricamento completato: {count} file" }),
  },
  failure: {
    connection: "Connessione interrotta",
    session: "Sessione scaduta: accedi di nuovo",
    forbidden: "Non hai il permesso di caricare qui",
    expired: "Caricamento scaduto: riprova dall'inizio",
    tooLarge: "Il file è troppo grande",
    noSpace: "Spazio esaurito",
    http: "Caricamento non riuscito (errore {status})",
    aborted: "Caricamento interrotto",
    generic: "Caricamento non riuscito",
  },
  folders: {
    one: "Una cartella non è stata caricata",
    many: plural({ one: "{count} cartella non è stata caricata", other: "{count} cartelle non sono state caricate" }),
    description: "Crea la cartella e carica dentro i file, uno alla volta o tutti insieme.",
  },
} as const;

export default defineMessages("files-upload", it, {
  panel: {
    title: "Prijenosi",
    hideFinished: "Sakrij završene",
    progressOf: "Napredak za {name}",
    cancelOf: "Otkaži prijenos datoteke {name}",
    retryOf: "Pokušaj ponovno prenijeti {name}",
    removeOf: "Ukloni {name} s popisa",
  },
  status: {
    waiting: "Na čekanju",
    retrying: "Veza je nestabilna: pokušaj {attempt} od 3…",
    progress: "{sent} od {total}",
    eta: "preostalo je oko {eta}",
    done: "Preneseno · {size}",
    cancelled: "Otkazano",
    failed: "Prijenos nije uspio",
  },
  announce: {
    active: plural({
      one: "Prijenos u tijeku: ostaje {count} datoteka, {percent}%",
      few: "Prijenos u tijeku: ostaju {count} datoteke, {percent}%",
      other: "Prijenos u tijeku: ostaje {count} datoteka, {percent}%",
    }),
    failed: plural({
      one: "{count} prijenos nije uspio",
      few: "{count} prijenosa nisu uspjela",
      other: "{count} prijenosa nisu uspjela",
    }),
    done: plural({
      one: "Prijenos je završen: {count} datoteka",
      few: "Prijenos je završen: {count} datoteke",
      other: "Prijenos je završen: {count} datoteka",
    }),
  },
  failure: {
    connection: "Veza je prekinuta",
    session: "Sesija je istekla: prijavi se ponovno",
    forbidden: "Nemaš dopuštenje za prijenos ovdje",
    expired: "Prijenos je istekao: pokušaj ponovno od početka",
    tooLarge: "Datoteka je prevelika",
    noSpace: "Nema slobodnog prostora",
    http: "Prijenos nije uspio (greška {status})",
    aborted: "Prijenos je prekinut",
    generic: "Prijenos nije uspio",
  },
  folders: {
    one: "Jedna mapa nije prenesena",
    many: plural({
      one: "{count} mapa nije prenesena",
      few: "{count} mape nisu prenesene",
      other: "{count} mapa nisu prenesene",
    }),
    description: "Stvori mapu pa u nju prenesi datoteke, jednu po jednu ili sve zajedno.",
  },
});
