import { request } from "node:https";
import { LookupError } from "./errors";
import { normalizeNameservers } from "./dns";
import { hostname, LOOKUP_TIMEOUT_MS, publicLookup } from "./network";
import { fillMissingRegistryData, parseRegistryDate, type RegistryData } from "./registry";

type RdapFetch = (url: string, init: RequestInit) => Promise<Response>;
const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

function httpsUrl(value: string): URL | null {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.port && !url.username && !url.password && hostname(url.hostname)
    ? url : null;
}

const fetchRdap: RdapFetch = (href, { signal, headers }) => new Promise((resolve, reject) => {
  const req = request(href, { signal: signal ?? undefined, headers: Object.fromEntries(new Headers(headers)), lookup: publicLookup }, (res) => {
    const code = res.statusCode ?? 502;
    const status = code >= 200 && code <= 599 ? code : 502;
    if (status !== 200) {
      const location = res.headers.location;
      res.destroy();
      resolve(new Response(null, { status, headers: location ? { location } : {} }));
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    res.on("error", reject);
    res.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > MAX_RESPONSE_BYTES) {
        res.destroy(new LookupError("parse"));
      } else {
        chunks.push(chunk);
      }
    });
    res.on("end", () => resolve(new Response(Buffer.concat(chunks).toString("utf8"))));
  });
  req.on("error", reject);
  req.end();
});

async function requestJson(fetch: RdapFetch, href: string, bootstrap = false): Promise<unknown> {
  const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
  let url = httpsUrl(href);
  for (let redirects = 0; url && redirects <= 3; redirects++) {
    const response = await fetch(url.href, {
      signal,
      redirect: "manual",
      headers: { Accept: bootstrap ? "application/json" : "application/rdap+json" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      const target = location && URL.parse(location, url);
      url = target ? httpsUrl(target.href) : null;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && !bootstrap) throw new LookupError("not_found");
      if (response.status === 429) throw new LookupError("rate_limited");
      throw new LookupError("network");
    }
    try {
      return await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) throw new LookupError("parse");
      throw error;
    }
  }
  throw new LookupError("network");
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown): string => typeof value === "string" ? value.trim() : "";

function parseBootstrap(payload: unknown): Map<string, URL> {
  const services = object(payload).services;
  if (!Array.isArray(services)) throw new LookupError("parse");
  const map = new Map<string, URL>();
  for (const entry of services) {
    const [suffixes, endpoints] = array(entry);
    const base = array(endpoints).map((value) => httpsUrl(str(value))).find((url) => url !== null);
    if (!base) continue;
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    for (const suffix of array(suffixes)) {
      if (str(suffix)) map.set(str(suffix).toLowerCase(), base);
    }
  }
  return map;
}

const bootstrapCache = new WeakMap<RdapFetch, { expires: number; services: Promise<Map<string, URL>> }>();

function getBootstrap(fetch: RdapFetch): Promise<Map<string, URL>> {
  const cached = bootstrapCache.get(fetch);
  if (cached && cached.expires > Date.now()) return cached.services;
  const services = requestJson(fetch, BOOTSTRAP_URL, true).then(parseBootstrap);
  const entry = { expires: Date.now() + CACHE_MS, services };
  bootstrapCache.set(fetch, entry);
  void services.catch(() => {
    if (bootstrapCache.get(fetch) === entry) bootstrapCache.delete(fetch);
  });
  return services;
}

function registrarName(entities: unknown): string | null {
  const queue = array(entities).slice();
  for (let i = 0; i < queue.length; i++) {
    const entity = object(queue[i]);
    if (array(entity.roles).includes("registrar")) {
      const card = array(array(entity.vcardArray)[1]);
      const name = card.map(array).find((part) => part[0] === "fn" && str(part[3]));
      if (name) return str(name[3]);
    }
    for (const child of array(entity.entities)) queue.push(child);
  }
  return null;
}

function parseDomain(payload: unknown): RegistryData {
  const domain = object(payload);
  const events = array(domain.events).map(object);
  const date = (action: string) => events.filter((event) => str(event.eventAction).toLowerCase() === action)
    .map((event) => parseRegistryDate(str(event.eventDate))).find((value) => value !== null) ?? null;
  const data = {
    registrar: registrarName(domain.entities),
    registeredAt: date("registration"),
    expiresAt: date("expiration"),
    nameservers: normalizeNameservers(array(domain.nameservers).map((ns) => str(object(ns).ldhName))),
    statuses: [...new Set(array(domain.status).map(str).filter(Boolean))],
  };
  if (domain.objectClassName !== "domain" && !str(domain.ldhName) && !data.registrar && !data.registeredAt &&
    !data.expiresAt && !data.nameservers.length && !data.statuses.length) throw new LookupError("parse");
  return data;
}

export async function lookupRdap(name: string, fetch: RdapFetch = fetchRdap): Promise<RegistryData> {
  const bootstrap = await getBootstrap(fetch);
  const labels = name.split(".");
  let base: URL | undefined;
  for (let start = 0; start < labels.length && !base; start++) {
    base = bootstrap.get(labels.slice(start).join("."));
  }
  if (!base) throw new LookupError("unsupported");
  const url = new URL(`domain/${name}`, base);
  const payload = await requestJson(fetch, url.href);
  const data = parseDomain(payload);
  if (data.registrar && data.expiresAt) return data;

  const links = array(object(payload).links).map(object);
  const related = links
    .filter((link) => link.rel === "related" && /^application\/rdap\+json(?:\s*;|$)/i.test(str(link.type)))
    .map((link) => httpsUrl(str(link.href)))
    .find((target) => target && target.href !== url.href);
  if (!related) return data;
  try {
    const secondary = parseDomain(await requestJson(fetch, related.href));
    return fillMissingRegistryData(data, secondary);
  } catch {
    // A thin registry answer still carries data worth keeping.
    return data;
  }
}

export type { RdapFetch };
