/** Words and times of the composer and the approval desk. Pure. */
import type { DraftKind, DraftOrigin } from "@/domain/mail/types";
import { addDaysKey, romeDateKey, romeTime, romeToUtc, weekdayIndex } from "@/domain/rome-time";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import mailCompose from "@/i18n/messages/mail-compose";
import servicesExtra from "@/i18n/messages/services-extra";
import { tFor } from "@/i18n/translate";

/**
 * Shortcuts that add one line to the instructions (UX.md «Prepara risposta»). `id` names the button
 * in the catalog (`chips.<id>`); `line` is the instruction given to the model, always Italian.
 */
export const INSTRUCTION_CHIPS = [
  { id: "accept", line: "Accetta la richiesta." },
  { id: "decline", line: "Declina con gentilezza." },
  { id: "moreDetails", line: "Chiedi più dettagli prima di dare una risposta." },
  { id: "callProposal", line: "Proponi una chiamata." },
  { id: "sendQuote", line: "Di' che inviamo il preventivo." },
  { id: "ackReceipt", line: "Conferma che abbiamo ricevuto il messaggio." },
] as const;

export const QUICK_REVISIONS = [
  { id: "shorter", line: "Rendi il testo più breve, senza perdere informazioni." },
  { id: "formal", line: "Rendi il testo più formale." },
  { id: "friendly", line: "Rendi il testo più cordiale." },
  { id: "english", line: "Riscrivi il testo in inglese." },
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
export function costLabel(usd: number | null | undefined, locale: Locale = "it"): string | null {
  if (usd == null || !Number.isFinite(usd) || usd <= 0) return null;
  const t = tFor(mailCompose, locale);
  const cents = usd * 100;
  if (cents < 0.1) return t("cost.under");
  if (cents < 100) return t("cost.cents", { value: cents.toLocaleString(INTL_TAG[locale], { maximumFractionDigits: 1 }) });
  return t("cost.dollars", { value: usd.toLocaleString(INTL_TAG[locale], { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });
}

/** The label on top of the draft. `byAssistant`: show it in the assistant's ink. */
export function draftHeading(
  draft: {
    origin: DraftOrigin;
    kind: DraftKind;
    model: string | null;
    costUsd: number | null;
    edited: boolean;
  },
  locale: Locale = "it",
): { title: string; detail: string | null; byAssistant: boolean } {
  const t = tFor(mailCompose, locale);
  if (draft.origin === "api") return { title: tFor(servicesExtra, locale)("agent.proposed"), detail: null, byAssistant: true };
  if (draft.origin !== "ai") return { title: t(`kind.${draft.kind}`), detail: null, byAssistant: false };
  if (draft.edited) return { title: t("heading.edited"), detail: null, byAssistant: true };
  const detail = [draft.model ? modelName(draft.model) : null, costLabel(draft.costUsd, locale)].filter(Boolean).join(" · ");
  return { title: t("heading.assistant"), detail: detail || null, byAssistant: true };
}

export function approveLabel(unchecked: number, locale: Locale = "it"): string {
  const t = tFor(mailCompose, locale);
  return unchecked > 0 ? t("approve.labelUnchecked", { count: unchecked }) : t("approve.label");
}

/** «9:41» */
export const clockLabel = (date: Date | number): string => romeTime(new Date(date)).replace(/^0/, "");

const WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

/** «oggi alle 18:00», «domani alle 9:00», «lunedì alle 9:00», «il 3 gen alle 9:00». */
export function whenLabel(date: Date, now: Date, locale: Locale = "it"): string {
  const t = tFor(mailCompose, locale);
  const key = romeDateKey(date);
  const today = romeDateKey(now);
  const time = clockLabel(date);
  if (key === today) return t("when.today", { time });
  if (key === addDaysKey(today, 1)) return t("when.tomorrow", { time });
  const [y, m, d] = key.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  for (let i = 2; i <= 6; i++) {
    if (key !== addDaysKey(today, i)) continue;
    const weekday = locale === "it" ? WEEKDAYS[weekdayIndex(key)] : new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "UTC", weekday: "long" }).format(day);
    return t("when.weekday", { weekday, time });
  }
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  const dateText =
    locale === "it"
      ? `${d} ${MONTHS[m - 1]}${sameYear ? "" : ` ${y}`}`
      : new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "UTC", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(day);
  return t("when.date", { date: dateText, time });
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The ready-made times of «Invia più tardi» (Rome time). */
export function scheduleChoices(now: Date, locale: Locale = "it"): { label: string; at: Date }[] {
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
    .map((at) => ({ label: capital(whenLabel(at, now, locale)), at }));
}

/** The value of a `datetime-local` field, read as Rome time; null when incomplete. */
export function fromLocalInput(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return m ? romeToUtc(m[1], m[2]) : null;
}

export const toLocalInput = (date: Date): string => `${romeDateKey(date)}T${romeTime(date)}`;

export function sizeLabel(bytes: number, locale: Locale = "it"): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString(INTL_TAG[locale], { maximumFractionDigits: 1 })} MB`;
}
