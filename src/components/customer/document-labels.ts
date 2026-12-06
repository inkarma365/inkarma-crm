/** Labels and colours of the document UI (client-safe: no database imports). */
export type DocCategory = "preventivo" | "contratto" | "offerta" | "fattura" | "altro";
export type DocQuoteStatus = "bozza" | "inviato" | "accettato" | "rifiutato";

export const CATEGORY_LABELS: Record<DocCategory, string> = {
  preventivo: "Preventivo",
  contratto: "Contratto",
  offerta: "Offerta",
  fattura: "Fattura",
  altro: "Altro",
};
export const CATEGORIES = Object.keys(CATEGORY_LABELS) as DocCategory[];

export const STATUS_LABELS: Record<DocQuoteStatus, string> = {
  bozza: "Bozza",
  inviato: "Inviato",
  accettato: "Accettato",
  rifiutato: "Rifiutato",
};
export const STATUSES = Object.keys(STATUS_LABELS) as DocQuoteStatus[];

/** Draft grey, sent blue, accepted green, refused red (text and background, both themes). */
export const STATUS_CLASS: Record<DocQuoteStatus, string> = {
  bozza: "bg-muted text-muted-foreground",
  inviato: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  accettato: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rifiutato: "bg-red-500/15 text-red-700 dark:text-red-300",
};

export const hasAmount = (c: DocCategory) => c === "preventivo" || c === "offerta" || c === "fattura";
export const hasStatus = (c: DocCategory) => c === "preventivo" || c === "offerta";

/** What the file picker accepts (the server decides on the content anyway). */
export const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx,.odt,.ods,.txt,.csv,image/*";
export const MAX_BYTES = 15 * 1024 * 1024;
export const ALLOWED_EXT = new Set(["pdf", "jpg", "jpeg", "png", "webp", "docx", "xlsx", "pptx", "odt", "ods", "txt", "csv"]);

export const fileExt = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
export const titleFromFileName = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 200);
