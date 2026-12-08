/** Email addresses: parse, normalize, format. Pure. Addresses are stored lowercase. */
import type { Address } from "./types";

const LOCAL = "[^\\s<>()\\[\\],;:\\\\\"@]+";
const LABEL = "[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_-]*[\\p{L}\\p{N}_])?";
const EMAIL = new RegExp(`^${LOCAL}@${LABEL}(?:\\.${LABEL})+$`, "u");

export function isEmailAddress(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value);
}

/** Trimmed, without `mailto:` and angle brackets, lowercase. Not validated. */
export function normalizeEmail(value: string): string {
  return value.trim().replace(/^<+|>+$/g, "").replace(/^mailto:/i, "").trim().toLowerCase();
}

const cleanName = (name: string) => name.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();

/** An envelope-like object → `Address`, or null when it carries no usable address. */
export function normalizeAddress(a: { name?: string | null; address?: string | null } | null | undefined): Address | null {
  const address = normalizeEmail(a?.address ?? "");
  if (!isEmailAddress(address)) return null;
  const name = cleanName(a?.name ?? "");
  return { name: name.toLowerCase() === address ? "" : name, address };
}

export function normalizeAddressList(list: readonly ({ name?: string | null; address?: string | null } | null)[] | null | undefined): Address[] {
  return (list ?? []).map(normalizeAddress).filter((a): a is Address => a !== null);
}

/** Splits a typed recipient list on `,` `;` and new lines, but not inside quotes or `<…>`. */
export function splitAddressList(input: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let angled = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted && ch === "\\" && i + 1 < input.length) {
      current += ch + input[++i];
      continue;
    }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "<") angled = true;
    else if (!quoted && ch === ">") angled = false;
    if (!quoted && !angled && (ch === "," || ch === ";" || ch === "\n")) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** `Mario Rossi <m@x.it>`, `"Rossi, Mario" <m@x.it>` or `m@x.it`; null when invalid. */
export function parseAddress(input: string): Address | null {
  const s = input.trim();
  const m = /^([\s\S]*?)<([^<>]*)>$/.exec(s);
  if (!m) return normalizeAddress({ address: s });
  let name = m[1].trim();
  if (name.length > 1 && name.startsWith('"') && name.endsWith('"')) name = name.slice(1, -1).replace(/\\(.)/g, "$1");
  return normalizeAddress({ name, address: m[2] });
}

/** Parses a typed list; `invalid` holds the pieces that are not addresses. */
export function parseAddressList(input: string): { addresses: Address[]; invalid: string[] } {
  const addresses: Address[] = [];
  const invalid: string[] = [];
  for (const piece of splitAddressList(input)) {
    const a = parseAddress(piece);
    if (a) addresses.push(a);
    else invalid.push(piece);
  }
  return { addresses: dedupeAddresses(addresses), invalid };
}

/** For display and for text fields (MIME headers are encoded by nodemailer, from the object). */
export function formatMailAddress(a: Address): string {
  if (!a.name) return a.address;
  const name = /[",;:<>()@[\]\\.]/.test(a.name) ? `"${a.name.replace(/[\\"]/g, "\\$&")}"` : a.name;
  return `${name} <${a.address}>`;
}

export function formatMailAddressList(list: readonly Address[]): string {
  return list.map(formatMailAddress).join(", ");
}

/**
 * One entry per address (first position wins, a later name fills an empty one), without the
 * addresses in `exclude`.
 */
export function dedupeAddresses(list: readonly Address[], exclude: readonly string[] = []): Address[] {
  const skip = new Set(exclude.map(normalizeEmail));
  const seen = new Map<string, Address>();
  for (const a of list) {
    const key = a.address.toLowerCase();
    if (skip.has(key)) continue;
    const known = seen.get(key);
    if (!known) seen.set(key, { name: a.name, address: key });
    else if (!known.name && a.name) known.name = a.name;
  }
  return [...seen.values()];
}

/** Lowercase domain part, "" when there is none. */
export function domainOf(address: string): string {
  const at = address.lastIndexOf("@");
  return at < 0 ? "" : normalizeEmail(address).split("@").pop()!.replace(/\.$/, "");
}

/** The name, or the address when there is no name. */
export function displayName(a: { name?: string | null; address: string }): string {
  return cleanName(a.name ?? "") || a.address;
}
