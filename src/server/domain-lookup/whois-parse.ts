import { normalizeNameservers } from "./dns";
import { LookupError } from "./errors";
import { hostname } from "./network";
import { parseRegistryDate, type RegistryData } from "./registry";

const noMatch = /^(?:no match(?: for\b|\.?$)|not found\b|no data found\b|domain(?: name)? not found\b|no entries found\b|no such domain\b|domain is (?:not registered|available)\b|status\s*:\s*(?:available|free)\s*$)/i;
const multilineFields = new Set([
  "domain", "domain name", "registered on", "renewal date", "expiry date",
  "expiration date", "domain status", "status", "registration status",
]);
const limit = /^(?:(?:whois )?limit exceeded\b|query (?:rate )?limit exceeded\b|maximum allowable queries\b|too many (?:requests|queries)\b|quota exceeded\b)/i;

export function parseWhois(text: string): RegistryData & { referral: string | null } {
  const values = new Map<string, string[]>();
  let block: string | null = null;
  const add = (key: string, value: string) => {
    if (!value) return;
    const items = values.get(key);
    if (items) items.push(value);
    else values.set(key, [value]);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const message = line.replace(/^%\s*/, "");
    if (noMatch.test(message)) throw new LookupError("not_found");
    if (limit.test(message)) throw new LookupError("rate_limited");

    if (/^registrar:?$/i.test(line)) {
      block = "registrar";
      continue;
    }
    if (/^name\s*servers:?$/i.test(line)) {
      block = "nameservers";
      continue;
    }
    if (!line || !/^\s/.test(rawLine)) block = null;
    const field = /^([a-z][a-z0-9 _-]*)\s*:\s*(.*)$/i.exec(line);
    if (field) {
      const fieldKey = field[1].trim().toLowerCase();
      const key: string = block === "registrar" ? `registrar ${fieldKey}` : fieldKey;
      add(key, field[2]);
      if (!field[2] && multilineFields.has(key)) {
        block = key;
      }
    } else if (block === "nameservers") {
      add("name server", line);
    } else if (block && values.get(block) === undefined) {
      add(block, line.replace(/\s+\[Tag\s*=.*$/i, ""));
    }
  }

  const get = (...keys: string[]) => keys.flatMap((key) => values.get(key) ?? []);
  const date = (...keys: string[]) => get(...keys).map(parseRegistryDate).find((value) => value !== null) ?? null;
  const data = {
    registrar: get("registrar organization", "registrar name", "registrar", "sponsoring registrar")[0] ?? null,
    registeredAt: date("creation date", "created", "registered on", "created on", "registration date"),
    expiresAt: date("registry expiry date", "expiry date", "expiration date", "expire date",
      "paid-till", "expires on", "renewal date", "registrar registration expiration date"),
    nameservers: normalizeNameservers(get("name server", "nameserver", "nserver")
      .map((value) => value.split(/\s+/, 1)[0])),
    statuses: [...new Set(get("domain status", "status", "registration status")
      .map((value) => value.split(/\s+https?:\/\//i, 1)[0].trim()))],
    referral: hostname(get("registrar whois server")[0] ?? ""),
  };
  if (!data.registrar && !data.registeredAt && !data.expiresAt && !data.statuses.length &&
    !data.nameservers.length && !data.referral &&
    !get("domain", "domain name").some((value) => hostname(value.split(/\s+/, 1)[0]))) {
    throw new LookupError("parse");
  }
  return data;
}
