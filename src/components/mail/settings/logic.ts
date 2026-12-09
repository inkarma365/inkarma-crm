/**
 * Pure helpers of the mail settings screens (client- and server-safe): presets of the new mailbox
 * wizard, texts of the sync state, costs and sizes, and the rows of the access lists.
 */
import accounts from "@/i18n/messages/mailset-accounts";
import rules from "@/i18n/messages/mailset-rules-logic";
import { tFor } from "@/i18n/translate";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import type { MailSecurity, SyncState } from "@/domain/mail/types";
import { romeDateKey } from "@/domain/rome-time";
import { formatTime, formatWhen } from "@/lib/format";

export type ActionState<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// ── New mailbox ──────────────────────────────────────────────────────────────────────────────

export const ACCOUNT_PRESETS = [
  { key: "mailcow", label: "Mailcow (inKarma)" },
  { key: "gmail", label: "Gmail" },
  { key: "altro", label: "Altro" },
] as const;
export type AccountPreset = (typeof ACCOUNT_PRESETS)[number]["key"];

export type ServerValues = {
  imapHost: string;
  imapPort: number;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: MailSecurity;
};

export function presetServers(preset: AccountPreset, presetHost: string): ServerValues {
  if (preset === "gmail") {
    return {
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecurity: "tls",
    };
  }
  if (preset === "mailcow") {
    return { imapHost: presetHost, imapPort: 993, imapSecurity: "tls", smtpHost: presetHost, smtpPort: 465, smtpSecurity: "tls" };
  }
  return { imapHost: "", imapPort: 993, imapSecurity: "tls", smtpHost: "", smtpPort: 587, smtpSecurity: "starttls" };
}

/** The port people expect when they change the security, unless they typed one of their own. */
export function portFor(protocol: "imap" | "smtp", security: MailSecurity, current: number): number {
  const known = protocol === "imap" ? { tls: 993, starttls: 143 } : { tls: 465, starttls: 587 };
  return current === known.tls || current === known.starttls ? known[security] : current;
}

// ── Sync state ───────────────────────────────────────────────────────────────────────────────

export type SyncSummary = { tone: "ok" | "errore" | "attesa" | "spenta"; label: string };

/** One sentence for the list of mailboxes. `error` is already an Italian sentence without secrets. */
export function syncSummary(state: SyncState, enabled: boolean, now: Date, locale: Locale = "it"): SyncSummary {
  const t = tFor(accounts, locale);
  if (!enabled) return { tone: "spenta", label: t("sync.disabled") };
  const today = (ms: number) => romeDateKey(new Date(ms)) === romeDateKey(now);
  if (state.status === "errore") {
    const error = state.error ?? t("sync.failed");
    if (!state.errorAt) return { tone: "errore", label: error };
    const date = new Date(state.errorAt);
    return { tone: "errore", label: today(state.errorAt)
      ? t("sync.failedToday", { error, time: formatTime(date, locale) })
      : t("sync.failedDay", { error, date: formatWhen(date, locale) }) };
  }
  if (state.status === "in_corso") return { tone: "attesa", label: t("sync.running") };
  if (state.status === "mai" || !state.lastSyncAt) return { tone: "attesa", label: t("sync.waiting") };
  const date = new Date(state.lastSyncAt);
  return { tone: "ok", label: today(state.lastSyncAt)
    ? t("sync.syncedToday", { time: formatTime(date, locale) })
    : t("sync.syncedDay", { date: formatWhen(date, locale) }) };
}

// ── Numbers ──────────────────────────────────────────────────────────────────────────────────

const decimal = (locale: Locale, v: number, max = 2, min = 0) =>
  new Intl.NumberFormat(INTL_TAG[locale], { maximumFractionDigits: max, minimumFractionDigits: min, useGrouping: "always" }).format(v);

export const formatInt = (v: number, locale: Locale = "it") => decimal(locale, Math.round(v), 0);

/** A `t.plural` sentence whose count groups the thousands like every other number here. */
export function groupedCount(text: string, count: number, locale: Locale): string {
  return text.replace(new Intl.NumberFormat(INTL_TAG[locale]).format(count), formatInt(count, locale));
}

/** OpenRouter bills in dollars: «0,4 cent» for the tiny ones, «1,25 $» otherwise. */
export function formatUsd(usd: number, locale: Locale = "it"): string {
  if (!usd) return "0 $";
  if (usd < 0.01) return tFor(rules, locale)("number.cents", { value: decimal(locale, usd * 100, usd < 0.001 ? 3 : 1) });
  return `${decimal(locale, usd, 2, 2)} $`;
}

/** Characters / 4, the same estimate the assistant's side uses. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function formatContext(tokens: number, locale: Locale = "it"): string {
  const t = tFor(rules, locale);
  if (!tokens) return t("number.contextUnknown");
  if (tokens >= 1_000_000) return t("number.contextMillions", { value: decimal(locale, tokens / 1_000_000, 1) });
  return t("number.contextThousands", { value: decimal(locale, tokens / 1000, 0) });
}

export function formatModelPrice(promptUsdPerM: number, completionUsdPerM: number, locale: Locale = "it"): string {
  const t = tFor(rules, locale);
  if (!promptUsdPerM && !completionUsdPerM) return t("number.priceUnknown");
  return t("number.price", { input: decimal(locale, promptUsdPerM, 3), output: decimal(locale, completionUsdPerM, 3) });
}

/** Share of the monthly budget, 0–100 (a budget of 0 is spent at once). */
export function budgetPercent(spent: number, budget: number): number {
  if (budget <= 0) return 100;
  return Math.min(100, Math.max(0, (spent / budget) * 100));
}

// ── Access and notifications ─────────────────────────────────────────────────────────────────

export type AccessRow = { userId: string; notify: boolean };

/**
 * The new rows of a mailbox after choosing which operators see it. Rows of administrators (who see
 * everything: their row only stores the notification choice) are kept, as is everybody's choice.
 */
export function accessAfterOperators(current: AccessRow[], operatorIds: string[], adminIds: string[]): AccessRow[] {
  const previous = new Map(current.map((r) => [r.userId, r.notify]));
  const admins = current.filter((r) => adminIds.includes(r.userId));
  const operators = [...new Set(operatorIds)]
    .filter((id) => !adminIds.includes(id))
    .map((userId) => ({ userId, notify: previous.get(userId) ?? true }));
  return [...admins, ...operators];
}

/**
 * The rows after changing who is notified. `notify` covers administrators and the operators with
 * access; an operator without a row never gets one here (a row would grant access).
 */
export function accessAfterNotify(current: AccessRow[], notify: Record<string, boolean>, adminIds: string[]): AccessRow[] {
  const rows = new Map(current.map((r) => [r.userId, r.notify]));
  for (const [userId, on] of Object.entries(notify)) {
    if (rows.has(userId) || adminIds.includes(userId)) rows.set(userId, on);
  }
  return [...rows].map(([userId, on]) => ({ userId, notify: on }));
}

/** `id` moved by `delta` places; the same array when it cannot move. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
