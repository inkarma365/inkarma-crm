/**
 * Threading (docs/posta/DESIGN.md «Thread»). Pure. Message-IDs are kept in the `<left@right>` form,
 * the one stored in `mail_message` and written into `In-Reply-To` / `References`.
 */

/** Days within which the subject fallback may join two messages. */
export const SUBJECT_THREAD_DAYS = 30;
const DAY_MS = 86_400_000;

const REPLY_PREFIX = /^\s*(?:(?:re|r|rif|fwd|fw|i|aw|wg)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*)+/i;

export function hasReplyPrefix(subject: string): boolean {
  return REPLY_PREFIX.test(subject);
}

/** Without «Re:», «R:», «Fwd:», «I:», «AW:»…, single spaces, lowercase: for comparison only. */
export function normalizeSubject(subject: string): string {
  return subject.replace(REPLY_PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Every Message-ID in a `References` / `In-Reply-To` header value, in order, each once. */
export function parseMessageIds(header: string | null | undefined): string[] {
  if (!header) return [];
  const found = header.match(/<[^<>\s]+>/g) ?? [];
  return [...new Set(found)].filter((id) => id.length <= 998);
}

/** `<left@right>` from a header value or a bare id; null when there is none. */
export function normalizeMessageId(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  const bracketed = parseMessageIds(s)[0];
  if (bracketed) return bracketed;
  return /^[^<>\s]+@[^<>\s]+$/.test(s) && s.length <= 996 ? `<${s}>` : null;
}

/** The ids to look up, nearest ancestor first: In-Reply-To, then References from the last one. */
export function ancestorIds(inReplyTo: string | null | undefined, references: readonly string[]): string[] {
  const ids = [inReplyTo, ...[...references].reverse()].map(normalizeMessageId);
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

/**
 * The thread of the nearest already-known ancestor, or null.
 * `knownByMessageId`: Message-ID → threadId of messages of the SAME mailbox.
 */
export function pickThreadId(
  knownByMessageId: ReadonlyMap<string, string>,
  inReplyTo: string | null | undefined,
  references: readonly string[],
): string | null {
  for (const id of ancestorIds(inReplyTo, references)) {
    const thread = knownByMessageId.get(id);
    if (thread) return thread;
  }
  return null;
}

export type ThreadCandidate = {
  threadId: string;
  subject: string;
  /** From, To and Cc addresses. */
  participants: readonly string[];
  date: Date;
};

const participantsKey = (list: readonly string[]) =>
  [...new Set(list.map((a) => a.trim().toLowerCase()).filter(Boolean))].sort().join(",");

/**
 * Fallback when no ancestor is known: same normalized subject, same participants, within 30 days.
 * At least one of the two subjects must be a reply or a forward, so that recurring notifications with
 * one fixed subject do not pile up into a single thread. The closest candidate in time wins.
 */
export function pickThreadBySubject(
  message: Omit<ThreadCandidate, "threadId">,
  candidates: readonly ThreadCandidate[],
): string | null {
  const subject = normalizeSubject(message.subject);
  const people = participantsKey(message.participants);
  if (!subject || !people) return null;
  const reply = hasReplyPrefix(message.subject);
  let best: { threadId: string; distance: number } | null = null;
  for (const c of candidates) {
    const distance = Math.abs(message.date.getTime() - c.date.getTime());
    if (distance > SUBJECT_THREAD_DAYS * DAY_MS) continue;
    if (!reply && !hasReplyPrefix(c.subject)) continue;
    if (normalizeSubject(c.subject) !== subject || participantsKey(c.participants) !== people) continue;
    if (!best || distance < best.distance) best = { threadId: c.threadId, distance };
  }
  return best?.threadId ?? null;
}
