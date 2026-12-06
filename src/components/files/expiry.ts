// Expiry choices of a share ("1, 3, 7, 14, 30 giorni, 3 mesi, data a scelta, nessuna").
// Shared by the share form (to preview the date) and the server actions (the real computation:
// the browser only sends the choice, never an instant). A share expires at the END of the chosen
// Rome calendar day, so "7 giorni" shown on Monday means "fino a lunedì prossimo, 23:59".
import { addDaysKey, isDateKey, romeDateKey, romeToUtc, splitKey } from "@/domain/rome-time";

export const EXPIRY_PRESETS = [
  { id: "1g", label: "1 giorno" },
  { id: "3g", label: "3 giorni" },
  { id: "7g", label: "7 giorni" },
  { id: "14g", label: "14 giorni" },
  { id: "30g", label: "30 giorni" },
  { id: "3m", label: "3 mesi" },
  { id: "data", label: "Data a scelta" },
  { id: "mai", label: "Nessuna scadenza" },
] as const;

export type ExpiryPreset = (typeof EXPIRY_PRESETS)[number]["id"];

export const DEFAULT_EXPIRY: ExpiryPreset = "7g";

/** What the form sends: the preset id and, for "data", the chosen day (YYYY-MM-DD). */
export type ExpiryChoice = { preset: ExpiryPreset; date?: string };

const DAYS: Partial<Record<ExpiryPreset, number>> = { "1g": 1, "3g": 3, "7g": 7, "14g": 14, "30g": 30 };
const MAX_YEARS = 10;

export function isExpiryPreset(v: unknown): v is ExpiryPreset {
  return EXPIRY_PRESETS.some((p) => p.id === v);
}

/** `key` + n calendar months, the day clamped to the end of a shorter month (31 Nov → 30 Nov). */
function addMonthsClamped(key: string, n: number): string {
  const [y, m, d] = splitKey(key);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  const mm = String(first.getUTCMonth() + 1).padStart(2, "0");
  return `${first.getUTCFullYear()}-${mm}-${String(day).padStart(2, "0")}`;
}

export type ExpiryResult = { ok: true; expiresAt: Date | null } | { ok: false; error: string };

/**
 * The instant a choice stands for (null = never). `choice` may come from the browser: anything
 * that is not exactly a known preset (or a real, future, not absurdly far day) is an error.
 */
export function resolveExpiry(choice: unknown, now: Date): ExpiryResult {
  if (typeof choice !== "object" || choice === null) return { ok: false, error: "Scegli una scadenza" };
  const { preset, date } = choice as { preset?: unknown; date?: unknown };
  if (!isExpiryPreset(preset)) return { ok: false, error: "Scadenza non valida" };
  if (preset === "mai") return { ok: true, expiresAt: null };
  const today = romeDateKey(now);
  let key: string;
  if (preset === "3m") key = addMonthsClamped(today, 3);
  else if (preset === "data") {
    if (!isDateKey(date)) return { ok: false, error: "Scegli la data di scadenza" };
    key = date;
  } else key = addDaysKey(today, DAYS[preset] ?? 7);
  if (key < today) return { ok: false, error: "La scadenza deve essere una data futura" };
  if (key > addMonthsClamped(today, MAX_YEARS * 12)) return { ok: false, error: "Scegli una scadenza entro 10 anni" };
  const expiresAt = romeToUtc(key, "23:59");
  if (expiresAt.getTime() <= now.getTime()) return { ok: false, error: "La scadenza deve essere una data futura" };
  return { ok: true, expiresAt };
}

/** The day key a choice resolves to, for the "fino al …" hint under the selector. */
export function expiryKey(choice: ExpiryChoice, now: Date): string | null {
  const r = resolveExpiry(choice, now);
  return r.ok && r.expiresAt ? romeDateKey(r.expiresAt) : null;
}
