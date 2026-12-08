/**
 * Email → ticket matching, duplicate detection and safe full-text queries. Pure: the caller
 * pre-fetches the candidates, these functions only decide.
 */
import { normalizeEmail } from "../mail/addresses";
import { ancestorIds } from "../mail/thread";
import { parseTicketTag, ticketBaseSubject } from "./code";

/** A ticket as the matcher sees it. */
export type MatchTicket = {
  id: string;
  number: number;
  requesterEmail: string;
  /** Other addresses already seen in the conversation (cc, earlier foreign senders). */
  participants?: readonly string[];
};

/** What the incoming email says about itself. */
export type MatchInput = {
  subject: string;
  /** `<id@host>` forms, as stored in `mail_message`. */
  inReplyTo: string | null;
  references: readonly string[];
  threadId: string | null;
  senderEmail: string;
};

/**
 * Candidates the caller looked up, already following `mergedIntoId`:
 * - `byNumber`: tickets by number (from the `[T-n]` tag);
 * - `byMessageId`: tickets owning a Message-ID (a sent reply's `sentMessageId`, a linked message's `emailMessageId`);
 * - `byThreadId`: tickets owning a Posta thread (a linked message's `threadId`).
 */
export type MatchCandidates = {
  byNumber: ReadonlyMap<number, MatchTicket>;
  byMessageId: ReadonlyMap<string, MatchTicket>;
  byThreadId: ReadonlyMap<string, MatchTicket>;
};

export type TicketMatch = {
  ticket: MatchTicket;
  via: "tag" | "riferimenti" | "thread";
  /** The sender is neither the requester nor a known participant. */
  foreignSender: boolean;
};

/** True when `sender` is neither the requester nor one of the known participants. */
export function isForeignSender(sender: string, requesterEmail: string, participants: readonly string[] = []): boolean {
  const s = normalizeEmail(sender);
  if (s === normalizeEmail(requesterEmail)) return false;
  return !participants.some((p) => normalizeEmail(p) === s);
}

/**
 * The ticket an incoming email belongs to, in this order: `[T-n]` tag in the subject, then
 * `In-Reply-To`/`References` (nearest ancestor first), then the Posta thread. Null = no ticket.
 */
export function matchTicket(input: MatchInput, c: MatchCandidates): TicketMatch | null {
  const done = (ticket: MatchTicket, via: TicketMatch["via"]): TicketMatch => ({
    ticket,
    via,
    foreignSender: isForeignSender(input.senderEmail, ticket.requesterEmail, ticket.participants),
  });
  const n = parseTicketTag(input.subject);
  const byTag = n === null ? undefined : c.byNumber.get(n);
  if (byTag) return done(byTag, "tag");
  for (const id of ancestorIds(input.inReplyTo, input.references)) {
    const t = c.byMessageId.get(id);
    if (t) return done(t, "riferimenti");
  }
  const byThread = input.threadId ? c.byThreadId.get(input.threadId) : undefined;
  return byThread ? done(byThread, "thread") : null;
}

// ── Duplicates ───────────────────────────────────────────────────────────────────────────────

/** Days within which an active ticket of the same requester counts as a possible duplicate. */
export const DUPLICATE_DAYS = 7;
/** Jaccard similarity from which two subjects are «simili». */
export const DUPLICATE_SIMILARITY = 0.6;

const wordsOf = (s: string): string[] => s.match(/[\p{L}\p{N}]+/gu) ?? [];

/** Subject for comparison: no `Re:`/tag, lowercase, no accents, words separated by one space. */
export function normalizeSubjectForDuplicates(subject: string): string {
  return wordsOf(
    ticketBaseSubject(subject)
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase(),
  ).join(" ");
}

/** Jaccard similarity (0..1) of the words of two subjects; 0 when either has no words. */
export function subjectSimilarity(a: string, b: string): number {
  const x = new Set(normalizeSubjectForDuplicates(a).split(" ").filter(Boolean));
  const y = new Set(normalizeSubjectForDuplicates(b).split(" ").filter(Boolean));
  if (x.size === 0 || y.size === 0) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

/** Same normalized subject or similarity ≥ `DUPLICATE_SIMILARITY`. */
export function isSimilarSubject(a: string, b: string): boolean {
  const na = normalizeSubjectForDuplicates(a);
  if (na !== "" && na === normalizeSubjectForDuplicates(b)) return true;
  return subjectSimilarity(a, b) >= DUPLICATE_SIMILARITY;
}

// ── Full-text query ──────────────────────────────────────────────────────────────────────────

const STOPWORDS = new Set(
  (
    // italiano
    "il lo la i gli le un uno una di a da in con su per tra fra e ed o ma se che chi cui non più come anche " +
    "del dello della dei degli delle al allo alla ai agli alle dal dallo dalla dai dagli dalle nel nello nella nei " +
    "negli nelle sul sullo sulla sui sugli sulle mi ti ci vi si ho hai ha abbiamo avete hanno sono sei è siamo " +
    "siete essere avere questo questa questi queste quello quella quelli quelle mio mia miei mie suo sua suoi sue " +
    "nostro nostra nostri nostre vostro vostra vostri vostre loro buongiorno buonasera salve grazie cordiali " +
    "saluti gentile gentili vorrei volevo posso potete potrei avrei ancora molto tutto tutti tutte sempre già " +
    "oggi ieri dopo prima sopra sotto senza dentro fuori quando dove perché perche quindi però pero allora solo ogni stato stata stati state fare fatto " +
    // english
    "the an and or but if of to in on at by for with from as is are was were be been being am do does did done " +
    "have has had having this that these those it its you your yours we our ours they them their he she his her " +
    "not no yes can could would should will shall may might must hello hi dear thanks thank regards please " +
    "about into over under again just very also than then there here what when where why how who"
  ).split(" "),
);

/** Terms of a FTS5 query are limited to this many. */
export const FTS_MAX_TERMS = 12;

/**
 * A safe FTS5 `MATCH` expression from free text: only alphanumeric terms of at least 3 characters,
 * Italian and English stopwords removed, each once, at most 12, every one quoted, joined with OR.
 * Returns "" when nothing is left: the caller must then skip the search.
 */
export function ftsQuery(text: string): string {
  const seen = new Set<string>();
  for (const raw of wordsOf(text.toLowerCase())) {
    if (raw.length < 3 || STOPWORDS.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    if (seen.size >= FTS_MAX_TERMS) break;
  }
  return [...seen].map((w) => `"${w}"`).join(" OR ");
}
