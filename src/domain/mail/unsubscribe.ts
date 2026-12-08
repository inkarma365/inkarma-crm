/** `List-Unsubscribe` (RFC 2369) and one-click (RFC 8058). Pure. */
import { isEmailAddress, normalizeEmail } from "./addresses";
import type { UnsubscribeMailto, UnsubscribeMethod, UnsubscribeMethods } from "./types";

const URL_MAX = 2000;
const ONE_CLICK = /^\s*list-unsubscribe\s*=\s*one-click\s*$/i;

function parseMailto(uri: string): UnsubscribeMailto | null {
  const [target, query = ""] = uri.slice("mailto:".length).split(/\?([\s\S]*)/);
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return null;
    }
  };
  const to = normalizeEmail((decode(target) ?? "").split(",")[0]);
  if (!isEmailAddress(to)) return null;
  const out: UnsubscribeMailto = { to };
  for (const pair of query.split("&")) {
    const [key, value = ""] = pair.split(/=([\s\S]*)/);
    const decoded = decode(value);
    if (decoded === null) continue;
    // never a line break in the subject: it would add headers to the message we send
    if (key.toLowerCase() === "subject") out.subject = decoded.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, 300);
    else if (key.toLowerCase() === "body") out.body = decoded.replace(/\r\n?/g, "\n").slice(0, 2000);
  }
  return out;
}

function parseWeb(uri: string): URL | null {
  try {
    const u = new URL(uri);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.username || u.password || !u.hostname ? null : u;
  } catch {
    return null;
  }
}

/**
 * The ways to unsubscribe a message offers. `postHeader` is `List-Unsubscribe-Post`, or the boolean
 * stored in `mail_message.listUnsubscribePost`. Only `<…>` URIs count; garbage is ignored.
 * `oneClickUrl` only for https with the one-click header; `httpUrl` is the page to open (https
 * preferred, plain http kept when it is all there is).
 */
export function parseListUnsubscribe(
  header: string | null | undefined,
  postHeader?: string | boolean | null,
): UnsubscribeMethods {
  const out: UnsubscribeMethods = {};
  if (!header) return out;
  let https: string | undefined;
  let http: string | undefined;
  for (const match of header.matchAll(/<([^<>]*)>/g)) {
    const uri = match[1].replace(/\s+/g, ""); // header folding may split a long URI
    if (!uri || uri.length > URL_MAX) continue;
    if (/^mailto:/i.test(uri)) {
      out.mailto ??= parseMailto(uri) ?? undefined;
      continue;
    }
    const url = parseWeb(uri);
    if (url?.protocol === "https:") https ??= url.href;
    else if (url) http ??= url.href;
  }
  if (!out.mailto) delete out.mailto;
  const oneClick = postHeader === true || (typeof postHeader === "string" && ONE_CLICK.test(postHeader));
  if (oneClick && https) out.oneClickUrl = https;
  const page = https ?? http;
  if (page) out.httpUrl = page;
  return out;
}

/** One-click first, then email, then the web page (DESIGN «Iscrizioni»); null = no way. */
export function bestUnsubscribeMethod(methods: UnsubscribeMethods): UnsubscribeMethod | null {
  if (methods.oneClickUrl) return "one_click";
  if (methods.mailto) return "mailto";
  return methods.httpUrl ? "link" : null;
}
