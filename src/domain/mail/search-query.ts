/**
 * The search box (docs/posta/UX.md «Lista»): `da:` `a:` `oggetto:` `ha:allegati` `è:nonletta`
 * `è:stella` `categoria:` `prima:` `dopo:`, quoted phrases, free words. Pure.
 */
import { isDateKey } from "../rome-time";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "./types";

export type SearchQuery = {
  /** Free words (unknown or invalid operators stay here, as typed). */
  words: string[];
  /** Quoted phrases. */
  phrases: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachments?: true;
  unread?: boolean;
  flagged?: true;
  category?: Category;
  /** Rome day keys: `before` excludes that day, `after` includes it. */
  before?: string;
  after?: string;
};

const TOKEN = /(?:([\p{L}]+):)?(?:"([^"]*)"?|(\S+))/gu;

function categoryOf(value: string): Category | undefined {
  const v = value.toLowerCase();
  return CATEGORIES.find((c) => c === v || CATEGORY_LABELS[c].toLowerCase() === v);
}

/** Applies one operator; false when the operator or its value is not recognised. */
function apply(q: SearchQuery, operator: string, value: string): boolean {
  const v = value.toLowerCase();
  switch (operator) {
    case "da":
      q.from.push(value);
      return true;
    case "a":
      q.to.push(value);
      return true;
    case "oggetto":
      q.subject.push(value);
      return true;
    case "ha":
      if (v !== "allegati" && v !== "allegato") return false;
      q.hasAttachments = true;
      return true;
    case "è":
    case "e":
      if (v === "nonletta" || v === "non-letta") q.unread = true;
      else if (v === "letta") q.unread = false;
      else if (v === "stella") q.flagged = true;
      else return false;
      return true;
    case "categoria": {
      const category = categoryOf(value);
      if (category) q.category = category;
      return !!category;
    }
    case "prima":
    case "dopo":
      if (!isDateKey(value)) return false;
      q[operator === "prima" ? "before" : "after"] = value;
      return true;
    default:
      return false;
  }
}

export function parseSearchQuery(input: string): SearchQuery {
  const q: SearchQuery = { words: [], phrases: [], from: [], to: [], subject: [] };
  for (const m of input.normalize("NFC").matchAll(TOKEN)) {
    const [all, operator, quoted, bare] = m;
    const value = (quoted ?? bare ?? "").trim();
    if (operator) {
      if (value && apply(q, operator.toLowerCase(), value)) continue;
      q.words.push(all); // unknown operator (or a URL, a time…): searched as written
    } else if (quoted !== undefined) {
      if (value) q.phrases.push(value);
    } else q.words.push(value);
  }
  return q;
}

export type FtsColumn = "subject" | "people" | "body";

const hasToken = (s: string) => /[\p{L}\p{N}]/u.test(s);
const ftsString = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * A safe FTS5 MATCH expression for `mail_message_fts`, or null when there is nothing to match.
 * Words match as prefixes, phrases exactly; `da:`/`a:` search `people`, `oggetto:` the subject.
 * `people` holds sender AND recipients: filter `da:`/`a:` on the message columns as well.
 */
export function ftsMatchExpression(q: Pick<SearchQuery, "words" | "phrases" | "from" | "to" | "subject">): string | null {
  const column = (name: FtsColumn, list: string[]) => list.filter(hasToken).map((s) => `${name} : ${ftsString(s)}*`);
  const parts = [
    ...q.words.filter(hasToken).map((w) => `${ftsString(w)}*`),
    ...q.phrases.filter(hasToken).map(ftsString),
    ...column("people", q.from),
    ...column("people", q.to),
    ...column("subject", q.subject),
  ];
  return parts.length ? parts.join(" AND ") : null;
}
