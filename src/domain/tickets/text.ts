/** Text helpers for tickets: masking, links, domains, canned responses, automated senders. Pure. */

/** `cliente@example.com` → `c***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${Array.from(email.slice(0, at))[0]}***${email.slice(at)}`;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;

/** Number of web links in a text (`http(s)://…` and `www.…`). */
export function countLinks(text: string): number {
  return text.match(URL_RE)?.length ?? 0;
}

/** HTML or BBCode links: `<a `, `[url`, `[link`. */
export function hasMarkupLinks(text: string): boolean {
  return /<\s*a[\s>]/i.test(text) || /\[\s*(?:url|link)\b/i.test(text);
}

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/**
 * Host of a site typed by a customer (`https://www.Example.com/shop?x=1`, `example.com/page`): lowercase,
 * no scheme, no `www.`, no port, path or credentials; IDN as punycode. Null when it is not a host
 * with a dot (an email address is not one).
 */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 2048 || /\s/.test(raw) || raw.includes("@")) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return HOST_RE.test(host) && !/^\d+(?:\.\d+){3}$/.test(host) ? host : null;
}

// i18n: data (the settings screen translates these by key: tickets-settings `canned.vars`)
/** Variables of a canned response (`{{nome}}`…), with the label shown in the settings. */
export const CANNED_VARS = [
  { key: "nome", label: "Nome del richiedente" },
  { key: "codice", label: "Codice della richiesta (T-1000)" },
  { key: "oggetto", label: "Oggetto della richiesta" },
  { key: "link", label: "Link al portale del cliente" },
  { key: "operatore", label: "Il tuo nome" },
] as const;
export type CannedVar = (typeof CANNED_VARS)[number]["key"];

/** Replaces the known `{{variables}}` that have a value; unknown ones and missing values stay as they are. */
export function fillCanned(body: string, vars: Partial<Record<CannedVar, string>>): string {
  return body.replace(/\{\{\s*([A-Za-z_]+)\s*\}\}/g, (all, name: string) => {
    const v = Object.hasOwn(vars, name) ? vars[name as CannedVar] : undefined;
    return typeof v === "string" ? v : all;
  });
}

/** `no-reply`, `noreply`, `donotreply`, `mailer-daemon`, `postmaster`, `bounce*`: never answered, never acknowledged. */
export function isAutomatedAddress(address: string): boolean {
  const local = address.trim().toLowerCase().replace(/^<|>$/g, "").split("@")[0] ?? "";
  return /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?(?:[-_.+=].*)?)$/.test(local) || /^bounce/.test(local);
}

export type LinkToken = { text: string } | { href: string; text: string };

/**
 * Splits plain text into text and link tokens for safe rendering: only `http:`/`https:` URLs become
 * links (render with `rel="noopener noreferrer nofollow"`); trailing punctuation stays outside.
 */
export function linkify(text: string): LinkToken[] {
  const out: LinkToken[] = [];
  let last = 0;
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"']+/gi)) {
    let url = m[0];
    while (/[.,;:!?)\]}'"»]$/.test(url)) url = url.slice(0, -1);
    let ok = false;
    try {
      const u = new URL(url);
      ok = u.protocol === "http:" || u.protocol === "https:";
    } catch {}
    if (!ok || url.length <= "http://".length) continue;
    const start = m.index ?? 0;
    if (start > last) out.push({ text: text.slice(last, start) });
    out.push({ href: url, text: url });
    last = start + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
