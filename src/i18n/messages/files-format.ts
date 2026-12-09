// Namespace files-format: relative dates, durations, counts and small labels shared by the file
// module (pure helpers in components/files/format.ts, paths.ts and the screens).
import { defineMessages, plural } from "../define.ts";

const it = {
  eta: {
    seconds: plural({ one: "{count} s", other: "{count} s" }),
    minutes: plural({ one: "{count} min", other: "{count} min" }),
    hours: plural({ one: "{count} h", other: "{count} h" }),
    hoursMinutes: "{hours} h {minutes} min",
  },
  modified: {
    now: "adesso",
    minutesAgo: plural({ one: "{count} min fa", other: "{count} min fa" }),
    hoursAgo: plural({ one: "{count} h fa", other: "{count} h fa" }),
    todayAt: "oggi alle {time}",
    yesterdayAt: "ieri alle {time}",
    daysAgo: plural({ one: "{count} giorno fa", other: "{count} giorni fa" }),
  },
  device: {
    automated: "Programma automatico",
    combined: "{browser} su {os}",
  },
  count: {
    folder: plural({ one: "{count} cartella", other: "{count} cartelle" }),
    file: plural({ one: "{count} file", other: "{count} file" }),
    item: plural({ one: "{count} elemento", other: "{count} elementi" }),
    download: plural({ one: "{count} download", other: "{count} download" }),
    recipient: plural({ one: "{count} persona", other: "{count} persone" }),
  },
  kind: {
    link: "Link",
    transfer: "Trasferimento",
  },
  downloadAll: {
    rootLabel: "Scarica tutto l'archivio",
    rootAria: "Scarica tutto l'archivio in un unico file ZIP",
    folderLabel: "Scarica la cartella",
    folderAria: "Scarica la cartella «{name}» in un unico file ZIP",
  },
} as const;

export default defineMessages("files-format", it, {
  eta: {
    seconds: plural({ one: "{count} sekunda", few: "{count} sekunde", other: "{count} sekundi" }),
    minutes: plural({ one: "{count} minuta", few: "{count} minute", other: "{count} minuta" }),
    hours: plural({ one: "{count} sat", few: "{count} sata", other: "{count} sati" }),
    hoursMinutes: "{hours} h i {minutes} min",
  },
  modified: {
    now: "upravo",
    minutesAgo: plural({ one: "prije {count} minutu", few: "prije {count} minute", other: "prije {count} minuta" }),
    hoursAgo: plural({ one: "prije {count} sat", few: "prije {count} sata", other: "prije {count} sati" }),
    todayAt: "danas u {time}",
    yesterdayAt: "jučer u {time}",
    daysAgo: plural({ one: "prije {count} dan", few: "prije {count} dana", other: "prije {count} dana" }),
  },
  device: {
    automated: "Automatski program",
    combined: "{browser} na {os}",
  },
  count: {
    folder: plural({ one: "{count} mapa", few: "{count} mape", other: "{count} mapi" }),
    file: plural({ one: "{count} datoteka", few: "{count} datoteke", other: "{count} datoteka" }),
    item: plural({ one: "{count} stavka", few: "{count} stavke", other: "{count} stavki" }),
    download: plural({ one: "{count} preuzimanje", few: "{count} preuzimanja", other: "{count} preuzimanja" }),
    recipient: plural({ one: "{count} primatelj", few: "{count} primatelja", other: "{count} primatelja" }),
  },
  kind: {
    link: "Poveznica",
    transfer: "Prijenos",
  },
  downloadAll: {
    rootLabel: "Preuzmi cijeli arhiv",
    rootAria: "Preuzmi cijeli arhiv u jednu ZIP datoteku",
    folderLabel: "Preuzmi mapu",
    folderAria: "Preuzmi mapu «{name}» u jednu ZIP datoteku",
  },
});
