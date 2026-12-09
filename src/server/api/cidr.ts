import { isIPv4, isIPv6 } from "node:net";

/** An address as a number. */
type Addr = { v: 4 | 6; n: bigint };

function parseV4(s: string): bigint | null {
  if (!isIPv4(s)) return null;
  return s.split(".").reduce((acc, p) => (acc << BigInt(8)) | BigInt(Number(p)), BigInt(0));
}

function parseV6(s: string): bigint | null {
  if (!isIPv6(s) || s.includes("%")) return null; // a zone id has no place in an allowlist
  let str = s;
  const tail = str.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const v4 = parseV4(tail[1]);
    if (v4 === null) return null;
    str = `${str.slice(0, -tail[1].length)}${(v4 >> BigInt(16)).toString(16)}:${(v4 & BigInt(0xffff)).toString(16)}`;
  }
  const [head, rest] = str.split("::");
  const h = head ? head.split(":") : [];
  const r = rest === undefined ? null : rest ? rest.split(":") : [];
  const groups = r === null ? h : [...h, ...Array<string>(8 - h.length - r.length).fill("0"), ...r];
  if (groups.length !== 8) return null;
  return groups.reduce((acc, g) => (acc << BigInt(16)) | BigInt(parseInt(g, 16)), BigInt(0));
}

const isMapped = (n: bigint) => n >> BigInt(32) === BigInt(0xffff); // ::ffff:0:0/96

/** All forms an address can be matched in: an IPv4-mapped IPv6 address matches as IPv4 and as IPv6. */
function addrForms(ip: string): Addr[] {
  const t = ip.trim();
  const v4 = parseV4(t);
  if (v4 !== null) return [{ v: 4, n: v4 }];
  const v6 = parseV6(t);
  if (v6 === null) return [];
  if (isMapped(v6)) return [{ v: 4, n: v6 & BigInt(0xffffffff) }, { v: 6, n: v6 }];
  return [{ v: 6, n: v6 }];
}

export type Cidr = { v: 4 | 6; base: bigint; prefix: number };

/** Parses `a.b.c.d/len` or an IPv6 CIDR (a bare address means /32 or /128). null when invalid. */
export function parseCidr(input: string): Cidr | null {
  const [addr, len, ...extra] = input.trim().split("/");
  if (extra.length > 0 || !addr) return null;
  const forms = addrForms(addr);
  if (forms.length === 0) return null;
  let a = forms[forms.length - 1]; // the IPv6 form of a mapped address, the only form otherwise
  let max = a.v === 4 ? 32 : 128;
  if (len !== undefined && !/^\d{1,3}$/.test(len)) return null;
  let prefix = len === undefined ? max : Number(len);
  if (prefix > max) return null;
  // ::ffff:a.b.c.d/N with N >= 96 is the IPv4 range a.b.c.d/(N-96)
  if (a.v === 6 && isMapped(a.n) && prefix >= 96) {
    a = { v: 4, n: a.n & BigInt(0xffffffff) };
    prefix -= 96;
    max = 32;
  }
  const hostBits = BigInt(max - prefix);
  return { v: a.v, base: (a.n >> hostBits) << hostBits, prefix };
}

export function isValidCidr(input: string): boolean {
  return parseCidr(input) !== null;
}

/** Canonical text of a valid CIDR, as stored (`10.0.0.0/8`); IPv6 as eight lower-case hex groups. */
export function normalizeCidr(input: string): string | null {
  const c = parseCidr(input);
  if (!c) return null;
  if (c.v === 4) {
    const o = [BigInt(24), BigInt(16), BigInt(8), BigInt(0)].map((s) => Number((c.base >> s) & BigInt(0xff)));
    return `${o.join(".")}/${c.prefix}`;
  }
  const g = Array.from({ length: 8 }, (_, i) => Number((c.base >> BigInt((7 - i) * 16)) & BigInt(0xffff)).toString(16));
  return `${g.join(":")}/${c.prefix}`;
}

/** True when `ip` (IPv4, IPv6 or IPv4-mapped) is inside at least one valid CIDR. Invalid input never matches. */
export function ipInCidrs(ip: string, cidrs: readonly string[]): boolean {
  const forms = addrForms(ip);
  if (forms.length === 0) return false;
  for (const raw of cidrs) {
    const c = parseCidr(raw);
    if (!c) continue;
    const bits = BigInt((c.v === 4 ? 32 : 128) - c.prefix);
    for (const f of forms) {
      if (f.v === c.v && f.n >> bits === c.base >> bits) return true;
    }
  }
  return false;
}
