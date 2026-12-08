// Namespace files-pages: the file browser page (/file), its loading state and the new transfer
// page (/file/trasferimento): titles, descriptions and the few messages the pages build.
import { defineMessages } from "../define.ts";

const it = {
  meta: {
    files: "File e trasferimenti · inKarma CRM",
    transfer: "Nuovo trasferimento · inKarma CRM",
  },
  files: {
    title: "File e trasferimenti",
    description: "Sfoglia, carica e condividi i file con un link, senza passare dalla posta.",
    shares: "Condivisioni",
    newTransfer: "Nuovo trasferimento",
    invalidPath: "Percorso non valido",
  },
  loading: {
    label: "Caricamento in corso",
  },
  transfer: {
    title: "Nuovo trasferimento",
    description: "Carica i file e manda un link a chi vuoi: scade da solo e dopo la scadenza i file vengono eliminati.",
    back: "Torna ai file",
  },
} as const;

export default defineMessages("files-pages", it, {
  meta: {
    files: "Datoteke i prijenosi · inKarma CRM",
    transfer: "Novi prijenos · inKarma CRM",
  },
  files: {
    title: "Datoteke i prijenosi",
    description: "Pregledaj, prenesi i podijeli datoteke poveznicom, bez slanja putem pošte.",
    shares: "Dijeljenja",
    newTransfer: "Novi prijenos",
    invalidPath: "Putanja nije ispravna",
  },
  loading: {
    label: "Učitavanje u tijeku",
  },
  transfer: {
    title: "Novi prijenos",
    description: "Prenesi datoteke i pošalji poveznicu kome želiš: istječe sama, a nakon isteka datoteke se brišu.",
    back: "Vrati se na datoteke",
  },
});
