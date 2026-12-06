import { domainToASCII, domainToUnicode } from "node:url";

/**
 * A domain as typed by an operator ("https://www.Esempio.it/contatti", "esempio.it.", "perché.it")
 * → stored form: lowercase ASCII (punycode for IDN), no scheme, path, port, trailing dot or
 * leading "www.". Null when it is not a plausible domain name (needs a dot, labels 1–63 chars of
 * a-z 0-9 and inner hyphens, TLD not all digits, total ≤ 253).
 */
export function normalizeDomainName(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme
  s = s.split(/[/?#]/, 1)[0]; // path, query, fragment
  s = s.replace(/^[^@]*@/, ""); // user:pass@
  s = s.replace(/:\d*$/, ""); // port
  s = s.replace(/\.+$/, ""); // trailing dot(s)
  if (s.startsWith("www.")) s = s.slice(4);
  if (!s) return null;
  const ascii = domainToASCII(s);
  if (!ascii || ascii.length > 253) return null;
  const labels = ascii.split(".");
  if (labels.length < 2) return null;
  for (const l of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) return null;
  }
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // an IPv4 address, not a domain
  return ascii;
}

/** For display: the Unicode form of a stored (punycode) name. */
export function displayDomainName(name: string): string {
  return domainToUnicode(name) || name;
}

/** The URL the uptime monitor checks when the domain has no `monitorUrl`. */
export function defaultMonitorUrl(name: string): string {
  return `https://${name}/`;
}
