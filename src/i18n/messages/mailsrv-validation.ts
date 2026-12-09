import { defineMessages } from "../define.ts";
import { ref, type MessageRef } from "../ref.ts";
import type { TextKey } from "../translate.ts";

const messages = defineMessages(
  "mailsrv-validation",
  {
    invalidText: "Testo non valido",
    maxChars: "Massimo {max} caratteri",
    invalidValue: "Valore non valido",
    invalidId: "Identificativo non valido",
    model: {
      pick: "Scegli un modello",
      tooLong: "Nome del modello troppo lungo",
      invalid: "Modello non valido: scrivi «produttore/modello» (es. google/gemini-3.5-flash-lite)",
    },
    server: {
      required: "Inserisci il nome del server",
      invalid: "Server non valido: scrivi solo il nome (es. imap.example.com), senza http, porta o percorso",
    },
    port: {
      required: "Inserisci la porta",
      integer: "La porta è un numero intero",
      range: "La porta va da 1 a 65535",
    },
    security: {
      pick: "Scegli il tipo di sicurezza",
    },
    password: {
      required: "Inserisci la password",
      tooLong: "Password troppo lunga",
    },
    monogram: {
      required: "Inserisci il monogramma",
      length: "Il monogramma ha uno o due caratteri",
    },
    email: {
      required: "Inserisci l'indirizzo email",
      invalid: "Indirizzo email non valido",
    },
    account: {
      name: "Inserisci il nome della casella",
      color: "Scegli un colore",
      username: "Inserisci il nome utente",
      syncDaysRequired: "Inserisci i giorni da sincronizzare",
      syncDaysInteger: "Inserisci un numero intero di giorni",
      syncDaysMin: "Almeno {min} giorni",
      syncDaysMax: "Al massimo {max} giorni",
      autoDraft: "Scegli quando preparare le bozze",
      spamAction: "Scegli cosa fare con lo spam",
      language: "Scegli la lingua",
      languageInvalid: "Lingua non valida (es. it)",
      notify: "Scegli le notifiche",
    },
    rule: {
      category: "Categoria non valida",
      condition: "Aggiungi almeno una condizione",
      folder: "Scegli la cartella di destinazione",
      priority: "Importanza non valida",
      action: "Scegli almeno un'azione",
      name: "Dai un nome alla regola",
      folderNeedsAccount: "Per spostare in una cartella precisa scegli la casella",
    },
    kb: {
      title: "Dai un titolo al documento",
      content: "Scrivi il contenuto",
      tooLong: "Documento troppo lungo (massimo 200.000 caratteri)",
      scope: "Scegli dove vale il documento",
    },
    skill: {
      fileName: "Nome del file non valido",
      fileNameTooLong: "Nome del file troppo lungo",
      fileType: "File non ammesso: solo .md, .txt, .json, .csv, .yaml, senza «..»",
      fileUnreadable: "File non leggibile",
      name: "Inserisci il nome della skill",
      nameInvalid: "Nome non valido: solo lettere minuscole, numeri e trattini (es. preventivi-siti)",
      description: "Scrivi quando usare la skill",
      body: "Scrivi le istruzioni",
      bodyTooLong: "Istruzioni troppo lunghe",
      tooManyFiles: "Al massimo {max} file",
      duplicateFiles: "File duplicati",
      filesTooBig: "I file della skill superano 512 KB in totale",
    },
    draft: {
      tooManyRecipients: "Al massimo {max} destinatari",
      subject: "Oggetto non valido",
      subjectTooLong: "Oggetto troppo lungo",
      bodyTooLong: "Messaggio troppo lungo (massimo 100 KB)",
      kind: "Tipo di messaggio non valido",
      version: "Versione non valida",
      tone: "Tono non valido",
      pickMessage: "Scegli l'email a cui rispondere",
      nothingToRevise: "Non c'è una bozza da riscrivere",
    },
  },
  {
    invalidText: "Nevaljan tekst",
    maxChars: "Najviše {max} znakova",
    invalidValue: "Nevaljana vrijednost",
    invalidId: "Nevaljan identifikator",
    model: {
      pick: "Odaberi model",
      tooLong: "Naziv modela je predug",
      invalid: "Nevaljan model: upiši „proizvođač/model“ (npr. google/gemini-3.5-flash-lite)",
    },
    server: {
      required: "Unesi naziv poslužitelja",
      invalid: "Nevaljan poslužitelj: upiši samo naziv (npr. imap.example.com), bez http, priključka ili putanje",
    },
    port: {
      required: "Unesi priključak",
      integer: "Priključak mora biti cijeli broj",
      range: "Priključak mora biti od 1 do 65535",
    },
    security: {
      pick: "Odaberi vrstu sigurnosti",
    },
    password: {
      required: "Unesi lozinku",
      tooLong: "Lozinka je preduga",
    },
    monogram: {
      required: "Unesi monogram",
      length: "Monogram ima jedan ili dva znaka",
    },
    email: {
      required: "Unesi e-mail adresu",
      invalid: "Nevaljana e-mail adresa",
    },
    account: {
      name: "Unesi naziv pretinca",
      color: "Odaberi boju",
      username: "Unesi korisničko ime",
      syncDaysRequired: "Unesi broj dana za sinkronizaciju",
      syncDaysInteger: "Unesi cijeli broj dana",
      syncDaysMin: "Najmanje dana: {min}",
      syncDaysMax: "Najviše dana: {max}",
      autoDraft: "Odaberi kada pripremati skice",
      spamAction: "Odaberi što učiniti s neželjenom poštom",
      language: "Odaberi jezik",
      languageInvalid: "Nevaljan jezik (npr. it)",
      notify: "Odaberi obavijesti",
    },
    rule: {
      category: "Nevaljana kategorija",
      condition: "Dodaj barem jedan uvjet",
      folder: "Odaberi odredišnu mapu",
      priority: "Nevaljana važnost",
      action: "Odaberi barem jednu radnju",
      name: "Upiši naziv pravila",
      folderNeedsAccount: "Za premještanje u određenu mapu odaberi pretinac",
    },
    kb: {
      title: "Upiši naslov dokumenta",
      content: "Napiši sadržaj",
      tooLong: "Dokument je predug (najviše 200.000 znakova)",
      scope: "Odaberi gdje dokument vrijedi",
    },
    skill: {
      fileName: "Nevaljan naziv datoteke",
      fileNameTooLong: "Naziv datoteke je predug",
      fileType: "Datoteka nije dopuštena: samo .md, .txt, .json, .csv, .yaml, bez „..“",
      fileUnreadable: "Datoteka nije čitljiva",
      name: "Unesi naziv vještine",
      nameInvalid: "Nevaljan naziv: samo mala slova, brojke i crtice (npr. preventivi-siti)",
      description: "Napiši kada koristiti vještinu",
      body: "Napiši upute",
      bodyTooLong: "Upute su preduge",
      tooManyFiles: "Najviše datoteka: {max}",
      duplicateFiles: "Datoteke se ponavljaju",
      filesTooBig: "Datoteke vještine ukupno prelaze 512 KB",
    },
    draft: {
      tooManyRecipients: "Najviše primatelja: {max}",
      subject: "Nevaljan predmet",
      subjectTooLong: "Predmet je predug",
      bodyTooLong: "Poruka je preduga (najviše 100 KB)",
      kind: "Nevaljana vrsta poruke",
      version: "Nevaljana verzija",
      tone: "Nevaljan ton",
      pickMessage: "Odaberi e-mail na koji odgovaraš",
      nothingToRevise: "Nema skice za ponovno pisanje",
    },
  },
);

export default messages;

const templates = Object.entries(messages.it).flatMap(([key, value]) =>
  typeof value === "string"
    ? [{ key, text: value }]
    : Object.entries(value).map(([child, text]) => ({ key: `${key}.${child}`, text: text as string })),
);

/** The reference behind an Italian zod message of these schemas, for code that rethrows it as a `UserError`. */
export function validationRef(message: string): MessageRef | undefined {
  for (const { key, text } of templates) {
    const names = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const pattern = text.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "(\\d+)");
    const found = new RegExp(`^${pattern}$`).exec(message);
    if (found) {
      const params = Object.fromEntries(names.map((name, i) => [name, found[i + 1]]));
      return ref(messages, key as TextKey<typeof messages.it>, names.length ? params : undefined);
    }
  }
}
