/**
 * Signals read from the headers, before any AI (docs/posta/DESIGN.md «Smistamento»). Pure.
 * Headers: names are matched case-insensitively; values in the order they appear in the message
 * (the first `Authentication-Results` is the one added by our own server, the topmost).
 */
import { AUTH_RESULTS, type AuthResult, type AuthResults } from "./types";

export type MailHeaders = Record<string, string | readonly string[] | undefined>;

/** Rspamd score from which a message is spam for certain. */
export const SPAM_CERTAIN_SCORE = 15;

export type HeuristicSignals = {
  /** Mass mailing: List-Unsubscribe, List-Id or `Precedence: bulk|list|junk`. */
  isBulk: boolean;
  /** `Auto-Submitted` other than "no", `X-Autoreply`, `X-Autorespond`, `Precedence: auto_reply`. (`X-Auto-Response-Suppress` alone is not enough: Outlook sets it on human mail.) */
  isAutomated: boolean;
  /** `X-Spam: Yes` or score ≥ 15. */
  spamCertain: boolean;
  /** The From domain is not authenticated (DMARC fail, or SPF and DKIM both failed). */
  authFailed: boolean;
  spamScore: number | null;
  auth: AuthResults;
  listId: string | null;
  /** Short Italian sentences for the triage prompt. */
  notes: string[];
};

function values(headers: MailHeaders, name: string): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name || value === undefined) continue;
    out.push(...(typeof value === "string" ? [value] : value));
  }
  return out.map((v) => v.trim()).filter(Boolean);
}

/** `Newsletter <news.example.com>` → `news.example.com` (lowercase), null when empty. */
export function parseListId(value: string | null | undefined): string | null {
  if (!value) return null;
  const id = /<([^<>]*)>/.exec(value)?.[1] ?? value;
  return id.trim().toLowerCase().slice(0, 255) || null;
}

/** spf / dkim / dmarc of one `Authentication-Results` value; any DKIM signature that passes counts. */
export function parseAuthenticationResults(value: string | null | undefined): AuthResults {
  const out: AuthResults = {};
  if (!value) return out;
  const clean = value.replace(/\([^()]*\)/g, " "); // comments may contain "=" and ";"
  for (const m of clean.matchAll(/(?:^|;)\s*(spf|dkim|dmarc)\s*=\s*([a-z]+)/gi)) {
    const method = m[1].toLowerCase() as keyof AuthResults;
    const result = m[2].toLowerCase() as AuthResult;
    if (!AUTH_RESULTS.includes(result)) continue;
    if (out[method] === undefined || result === "pass") out[method] = result;
  }
  return out;
}

/** Rspamd score from `X-Spamd-Result` / `X-Rspamd-Score` / `X-Spam-Score` (the highest found). */
export function parseSpamScore(headers: MailHeaders): number | null {
  const found: number[] = [];
  for (const v of values(headers, "x-spamd-result")) {
    const m = /\[\s*(-?\d+(?:\.\d+)?)\s*\//.exec(v);
    if (m) found.push(Number(m[1]));
  }
  for (const v of [...values(headers, "x-rspamd-score"), ...values(headers, "x-spam-score")]) {
    if (/^-?\d+(?:\.\d+)?$/.test(v)) found.push(Number(v));
  }
  return found.length ? Math.max(...found) : null;
}

/** The From domain is not authenticated: DMARC fail, or (no DMARC pass) SPF and DKIM both failed. DMARC pass wins over a failed SPF. */
export function isAuthFailed(auth: Pick<AuthResults, "spf" | "dkim" | "dmarc">): boolean {
  return (
    auth.dmarc === "fail" ||
    (auth.dmarc !== "pass" && (auth.spf === "fail" || auth.spf === "softfail") && auth.dkim === "fail")
  );
}

/**
 * Intake only: the sender may be forged, so no acknowledgement goes to it. DMARC fail, or SPF
 * fail/softfail with no DKIM pass and no DMARC pass (stricter than `isAuthFailed`, which needs DKIM to fail).
 */
export function ackUnsafe(auth: Pick<AuthResults, "spf" | "dkim" | "dmarc">): boolean {
  if (auth.dmarc === "fail") return true;
  return (auth.spf === "fail" || auth.spf === "softfail") && auth.dkim !== "pass" && auth.dmarc !== "pass";
}

export function heuristicSignals(headers: MailHeaders): HeuristicSignals {
  const notes: string[] = [];
  const listId = parseListId(values(headers, "list-id")[0]);
  const precedence = values(headers, "precedence").some((v) => /^(bulk|list|junk)\b/i.test(v));
  const isBulk = !!listId || precedence || values(headers, "list-unsubscribe").length > 0;
  if (isBulk) notes.push("Invio massivo (lista o newsletter)");

  const isAutomated =
    values(headers, "auto-submitted").some((v) => !/^no\b/i.test(v)) ||
    values(headers, "x-autoreply").length > 0 ||
    values(headers, "x-autorespond").length > 0 ||
    values(headers, "precedence").some((v) => /^auto[_-]?reply\b/i.test(v));
  if (isAutomated) notes.push("Messaggio automatico (intestazioni di risposta automatica)");

  const spamScore = parseSpamScore(headers);
  const flagged = values(headers, "x-spam").some((v) => /^yes\b/i.test(v));
  const spamCertain = flagged || (spamScore !== null && spamScore >= SPAM_CERTAIN_SCORE);
  if (spamScore !== null) notes.push(`Punteggio antispam del server: ${spamScore.toLocaleString("it-IT")}`);
  if (spamCertain) notes.push("Il server di posta lo segna come spam");

  const auth = parseAuthenticationResults(values(headers, "authentication-results")[0]);
  const authFailed = isAuthFailed(auth);
  if (authFailed) {
    const detail = (["spf", "dkim", "dmarc"] as const).map((k) => `${k.toUpperCase()} ${auth[k] ?? "assente"}`).join(", ");
    notes.push(`Mittente non verificato (${detail})`);
  }

  return { isBulk, isAutomated, spamCertain, authFailed, spamScore, auth, listId, notes };
}
