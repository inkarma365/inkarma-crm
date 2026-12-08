/** The search box as SQL conditions on `mail_message` (full text through `mail_message_fts`). */
import { eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { mailMessage } from "@/db/schema";
import { ftsMatchExpression, parseSearchQuery } from "@/domain/mail/search-query";
import { romeToUtc } from "@/domain/rome-time";

const contains = (column: SQL, value: string) => sql`instr(lower(${column}), ${value.toLowerCase()}) > 0`;

/** Conditions of a search string; empty array when there is nothing to search. */
export function searchConditions(input: string): SQL[] {
  const q = parseSearchQuery(input.slice(0, 300));
  const out: SQL[] = [];

  const match = ftsMatchExpression(q);
  if (match) {
    out.push(sql`${mailMessage}.rowid in (select rowid from mail_message_fts where mail_message_fts match ${match})`);
  } else if (q.words.length || q.phrases.length) {
    // only punctuation: nothing can match
    out.push(sql`0`);
  }
  // `people` mixes senders and recipients: da:/a: also look at their own columns
  for (const from of q.from) out.push(contains(sql`${mailMessage.fromName} || ' ' || ${mailMessage.fromAddress}`, from));
  for (const to of q.to) out.push(contains(sql`${mailMessage.to} || ' ' || ${mailMessage.cc}`, to));
  if (q.hasAttachments) out.push(eq(mailMessage.hasAttachments, true));
  if (q.unread !== undefined) out.push(eq(mailMessage.seen, !q.unread));
  if (q.flagged) out.push(eq(mailMessage.flagged, true));
  if (q.category) out.push(eq(mailMessage.category, q.category));
  if (q.before) out.push(lt(mailMessage.receivedAt, romeToUtc(q.before)));
  if (q.after) out.push(gte(mailMessage.receivedAt, romeToUtc(q.after)));
  return out;
}
