/** Ticket codes and the `[T-1000]` tag in email subjects. Pure. */

/** First ticket number: `nextSequence` starts at 1, so the number is `sequence + 999`. */
export const TICKET_FIRST_NUMBER = 1000;

const TAG_RE = /\[T-(\d{4,9})\]/;
const CODE_RE = /^T-(\d{4,9})$/i;
/** Leading reply/forward prefixes in the usual languages (`Re:`, `R:`, `RE :`, `Rif:`, `Fwd:`, `AW:`…), repeatable. */
const PREFIX_RE = /^\s*(?:(?:re|r|rif|aw|sv|fwd?|i|inoltro)\s*(?:\[\d+\])?\s*:\s*)+/i;

/** `1000` → `T-1000`. */
export function ticketCode(number: number): string {
  return `T-${number}`;
}

/** `1000` → `[T-1000]`. */
export function ticketTag(number: number): string {
  return `[T-${number}]`;
}

/** The ticket number in a `[T-1000]` tag anywhere in the subject, or null. */
export function parseTicketTag(subject: string): number | null {
  const m = TAG_RE.exec(subject);
  return m ? Number(m[1]) : null;
}

/** `T-1000` (any case, nothing else around it) → 1000, else null. */
export function parseTicketCode(code: string): number | null {
  const m = CODE_RE.exec(code.trim());
  return m ? Number(m[1]) : null;
}

/** The subject without leading `Re:`/`Fwd:` prefixes, any `[T-n]` tag and extra spaces. */
export function ticketBaseSubject(subject: string): string {
  return subject
    .replace(/\[T-\d{4,9}\]/g, " ")
    .replace(PREFIX_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** `Re: [T-1000] subject`: never a second tag nor a second `Re:`. */
export function ticketSubject(number: number, subject: string): string {
  const base = ticketBaseSubject(subject);
  return base ? `Re: ${ticketTag(number)} ${base}` : `Re: ${ticketTag(number)}`;
}

/** Staff desk path of a ticket: `/assistenza/T-1000`. */
export function ticketDeskPath(number: number): string {
  return `/assistenza/${ticketCode(number)}`;
}

/** Public portal URL: `<baseUrl>/tickets/<token>` (no trailing slash on `baseUrl`). */
export function ticketPortalUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/tickets/${token}`;
}
