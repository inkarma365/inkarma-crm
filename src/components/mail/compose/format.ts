/** Words and times of the composer and the approval desk. Pure. */
import type { DraftKind, DraftOrigin } from "@/domain/mail/types";
import { addDaysKey, romeDateKey, romeTime, romeToUtc, weekdayIndex } from "@/domain/rome-time";

/** Shortcuts that add one line to the instructions (UX.md «Prepara risposta»). */
export const INSTRUCTION_CHIPS = [
  { label: "Accetta", line: "Accetta la richiesta." },
  { label: "Declina con gentilezza", line: "Declina con gentilezza." },
  { label: "Chiedi più dettagli", line: "Chiedi più dettagli prima di dare una risposta." },
  { label: "Proponi una chiamata", line: "Proponi una chiamata." },
  { label: "Invia il preventivo", line: "Di' che inviamo il preventivo." },
  { label: "Conferma ricezione", line: "Conferma che abbiamo ricevuto il messaggio." },
] as const;

export const QUICK_REVISIONS = [
  { label: "Più breve", line: "Rendi il testo più breve, senza perdere informazioni." },
  { label: "Più formale", line: "Rendi il testo più formale." },
  { label: "Più cordiale", line: "Rendi il testo più cordiale." },
  { label: "In inglese", line: "Riscrivi il testo in inglese." },
] as const;

/** Adds a line to the instructions, once. */
export function appendLine(text: string, line: string): string {
  const lines = text.split("\n").map((l) => l.trim());
  if (lines.includes(line)) return text;
  const base = text.replace(/\s+$/, "");
  return base ? `${base}\n${line}` : line;
}

/** «google/gemini-4-hydrogen» → «Gemini 4 Hydrogen». */
export function modelName(slug: string): string {
  const name = slug.split("/").pop()!.split(":")[0];
  return name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (/^(gpt|ai|glm)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

/** What one generation cost, in US cents: «0,4 cent». */
export function costLabel(usd: number | null | undefined): string | null {
  if (usd == null || !Number.isFinite(usd) || usd <= 0) return null;
  const cents = usd * 100;
  if (cents < 0.1) return "meno di 0,1 cent";
  if (cents < 100) return `${cents.toLocaleString("it-IT", { maximumFractionDigits: 1 })} cent`;
  return `${usd.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

const KIND_TITLE: Record<DraftKind, string> = {
  nuova: "Nuova email",
  risposta: "La tua risposta",
  risposta_tutti: "La tua risposta a tutti",
  inoltro: "Inoltro",
};

/** The label on top of the draft. `byAssistant`: show it in the assistant's ink. */
export function draftHeading(draft: {
  origin: DraftOrigin;
  kind: DraftKind;
  model: string | null;
  costUsd: number | null;
  edited: boolean;
}): { title: string; detail: string | null; byAssistant: boolean } {
  if (draft.origin === "api") return { title: "Proposta dall'agente", detail: null, byAssistant: true };
  if (draft.origin !== "ai") return { title: KIND_TITLE[draft.kind], detail: null, byAssistant: false };
  if (draft.edited) return { title: "Bozza modificata da te", detail: null, byAssistant: true };
  const detail = [draft.model ? modelName(draft.model) : null, costLabel(draft.costUsd)].filter(Boolean).join(" · ");
  return { title: "Bozza dell'assistente", detail: detail || null, byAssistant: true };
}

export function approveLabel(unchecked: number): string {
  return unchecked > 0 ? `Approva e invia (${unchecked} da verificare)` : "Approva e invia";
}

/** «9:41» */
export const clockLabel = (date: Date | number): string => romeTime(new Date(date)).replace(/^0/, "");

const WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

/** «oggi alle 18:00», «domani alle 9:00», «lunedì alle 9:00», «il 3 gen alle 9:00». */
export function whenLabel(date: Date, now: Date): string {
  const key = romeDateKey(date);
  const today = romeDateKey(now);
  const at = `alle ${clockLabel(date)}`;
  if (key === today) return `oggi ${at}`;
  if (key === addDaysKey(today, 1)) return `domani ${at}`;
  for (let i = 2; i <= 6; i++) if (key === addDaysKey(today, i)) return `${WEEKDAYS[weekdayIndex(key)]} ${at}`;
  const [y, m, d] = key.split("-").map(Number);
  const year = key.slice(0, 4) === today.slice(0, 4) ? "" : ` ${y}`;
  return `il ${d} ${MONTHS[m - 1]}${year} ${at}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The ready-made times of «Invia più tardi» (Rome time). */
export function scheduleChoices(now: Date): { label: string; at: Date }[] {
  const today = romeDateKey(now);
  const tomorrow = addDaysKey(today, 1);
  const monday = addDaysKey(today, 7 - weekdayIndex(today));
  const days = [
    { key: today, time: "18:00" },
    { key: tomorrow, time: "09:00" },
    ...(monday === tomorrow ? [] : [{ key: monday, time: "09:00" }]),
  ];
  return days
    .map(({ key, time }) => romeToUtc(key, time))
    .filter((at) => at.getTime() > now.getTime() + 5 * 60_000)
    .map((at) => ({ label: capital(whenLabel(at, now)), at }));
}

/** The value of a `datetime-local` field, read as Rome time; null when incomplete. */
export function fromLocalInput(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return m ? romeToUtc(m[1], m[2]) : null;
}

export const toLocalInput = (date: Date): string => `${romeDateKey(date)}T${romeTime(date)}`;

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("it-IT", { maximumFractionDigits: 1 })} MB`;
}
