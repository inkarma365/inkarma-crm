import { createConnection } from "node:net";
import { LookupError } from "./errors";
import { LOOKUP_TIMEOUT_MS, hostname, publicLookup } from "./network";
import { fillMissingRegistryData, type RegistryData } from "./registry";
import { parseWhois } from "./whois-parse";

export type WhoisQuery = (server: string, query: string) => Promise<string>;

const MAX_BYTES = 64 * 1024;
const CACHE_MS = 24 * 60 * 60 * 1000;

export const queryWhois: WhoisQuery = (server, query) => new Promise((resolve, reject) => {
  const host = hostname(server);
  if (!host) return reject(new LookupError("network"));
  const socket = createConnection({ host, port: 43, lookup: publicLookup });
  const timer = setTimeout(() => socket.destroy(new LookupError("timeout")), LOOKUP_TIMEOUT_MS);
  const chunks: Buffer[] = [];
  let length = 0;
  let truncated = false;
  socket.on("connect", () => socket.write(query + "\r\n"));
  socket.on("data", (chunk: Buffer) => {
    const part = chunk.subarray(0, MAX_BYTES - length);
    chunks.push(part);
    length += part.length;
    if (length === MAX_BYTES) {
      truncated = true;
      socket.destroy();
    }
  });
  socket.on("error", reject);
  socket.on("close", () => {
    clearTimeout(timer);
    const text = Buffer.concat(chunks).toString("utf8");
    resolve(truncated ? text.slice(0, text.lastIndexOf("\n") + 1) : text);
  });
});

const referralCaches = new WeakMap<WhoisQuery, Map<string, {
  expires: number;
  server: Promise<string | null>;
}>>();

async function findWhoisServer(tld: string, query: WhoisQuery): Promise<string> {
  if (tld === "it") return "whois.nic.it";
  let cache = referralCaches.get(query);
  if (!cache) {
    cache = new Map();
    referralCaches.set(query, cache);
  }
  let entry = cache.get(tld);
  if (!entry || entry.expires <= Date.now()) {
    const server = query("whois.iana.org", tld).then((text) => {
      const match = /^whois:\s*([^\s]+)[ \t]*$/im.exec(text);
      return match ? hostname(match[1]) : null;
    });
    entry = { expires: Date.now() + CACHE_MS, server };
    cache.set(tld, entry);
    const thisEntry = entry;
    void server.catch(() => {
      if (cache.get(tld) === thisEntry) cache.delete(tld);
    });
  }
  const server = await entry.server;
  if (!server) throw new LookupError("unsupported");
  return server;
}

export async function lookupWhois(name: string, query: WhoisQuery = queryWhois): Promise<RegistryData> {
  const tld = name.slice(name.lastIndexOf(".") + 1);
  const server = await findWhoisServer(tld, query);
  const question = tld === "de" ? `-T dn,ace ${name}` : tld === "jp" ? `${name}/e` : name;
  const data = parseWhois(await query(server, question));
  if (!data.referral || data.referral === server) return data;

  try {
    const registrar = parseWhois(await query(data.referral, name));
    return fillMissingRegistryData(data, registrar);
  } catch {
    // The registry answer is usable even if the optional registrar lookup fails.
    return data;
  }
}
