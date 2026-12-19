import { recoveryMessage } from "@/i18n/notify-duration";
import { randomUUID } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { addAbortSignal } from "node:stream";
import { TLSSocket } from "node:tls";
import { constants, createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, domainCheck, domainName, user, type SiteStatus } from "@/db/schema";
import { defaultMonitorUrl, displayDomainName } from "@/domain/domain-name";
import type { Deps, NotifyPayload } from "@/server/deps";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { fireNotify } from "@/server/jobs";
import { getSettings } from "@/server/settings";

export type SiteCheck = {
  status: SiteStatus;
  httpStatus: number | null;
  responseMs: number | null;
  /** Italian, short; null when online. */
  error: string | null;
  finalUrl: string | null;
  sslExpiresAt: Date | null;
  sslIssuer: string | null;
};

export type CheckSiteOptions = {
  allowPrivate?: boolean;
  timeoutMs?: number;
  lookup?: (host: string, options: { all: true }) => Promise<LookupAddress[]>;
  now?: () => number | Date;
};

const MAX_BODY_BYTES = 256 * 1024;
const MAX_SMALL_PAGE_BYTES = 20 * 1024;
const MAX_REDIRECTS = 5;
const PORTS = new Set(["80", "443", "8080", "8443"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// i18n: data (error wording stored in domain_check.error, Italian)
export const ERROR_PAGE_MARKERS = [
  { scope: "small", pattern: /^Error establishing a database connection[.!]?$/im, error: "Errore del database (WordPress)" },
  { scope: "small", pattern: /^There has been a critical error on this website[.!]?$/im, error: "Errore critico (WordPress)" },
  { scope: "small", pattern: /^Briefly unavailable for scheduled maintenance(?:\. Check back in a minute\.)?[.!]?$/im, error: "Manutenzione in corso (WordPress)" },
  { scope: "body", pattern: /<b>\s*(?:Fatal|Parse) error(?::<\/b>|<\/b>:)/i, error: "Errore PHP" },
  { scope: "smallBody", pattern: /^[ \t]*(?:Fatal|Parse) error:[ \t]+\S/im, error: "Errore PHP" },
  { scope: "small", pattern: /^(?:This )?Account Suspended[.!]?$/im, error: "Account di hosting sospeso" },
  { scope: "body", pattern: /\b(?:src|href)\s*=\s*["'][^"'<>\s]*\/cgi-sys\/suspendedpage\.cgi(?:[?#][^"'<>]*)?["']/i, error: "Account di hosting sospeso" },
  { scope: "title", pattern: /^(?:502 Bad Gateway|(?:503 )?Service (?:Temporarily )?Unavailable)$/i, error: "Servizio temporaneamente non disponibile" },
  { scope: "title", pattern: /^(?:Domain Parked (?:With|by) (?:GoDaddy|Namecheap|VentraIP Australia)|Domain For Sale [|–-] Sedo)$/i, error: "Dominio parcheggiato" },
  { scope: "small", pattern: /^(?:This domain is parked (?:with|by) (?:GoDaddy|Namecheap)|Questo dominio (?:è registrato con|è in parking su) (?:Aruba\.it|Register\.it))[.!]?$/im, error: "Dominio parcheggiato" },
] as const;

const blockedIpv4 = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) {
  blockedIpv4.addSubnet(prefix, bits);
}
// Require global unicast IPv6. This also excludes IPv4-mapped and translation addresses.
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
for (const [prefix, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) {
  blockedIpv6.addSubnet(prefix, bits, "ipv6");
}

function isPublic({ address, family }: LookupAddress): boolean {
  if (family === 4) return !blockedIpv4.check(address, "ipv4");
  return globalIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
}

class SiteCheckError extends Error {
  constructor(message: string, readonly status: SiteStatus = "errore") {
    super(message);
  }
}

async function verifiedLookup(host: string, opts: CheckSiteOptions): Promise<LookupFunction> {
  const family = isIP(host);
  const lookup: NonNullable<CheckSiteOptions["lookup"]> = opts.lookup ?? dnsLookup;
  const addresses = family ? [{ address: host, family }] : await lookup(host, { all: true });
  if (!addresses.length) throw new SiteCheckError("Dominio inesistente (DNS)", "offline");
  if (addresses.some((ip) => !ip.family || isIP(ip.address) !== ip.family || (!opts.allowPrivate && !isPublic(ip)))) {
    throw new SiteCheckError("Indirizzo non consentito (rete privata)");
  }
  // Native dual-stack fallback may try several addresses, all from this verified DNS snapshot.
  return (_host, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  };
}

async function requestPage(url: URL, opts: CheckSiteOptions, signal: AbortSignal): Promise<IncomingMessage> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SiteCheckError("Protocollo non consentito (usa HTTP o HTTPS)");
  }
  if (url.port && !PORTS.has(url.port)) throw new SiteCheckError("Porta non consentita");
  if (url.username || url.password) throw new SiteCheckError("Indirizzo con credenziali non consentito");

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const lookup = await verifiedLookup(host, opts);
  signal.throwIfAborted();

  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const options = {
    agent: false, // Each hop opens a new connection using the verified addresses.
    lookup,
    autoSelectFamily: true,
    servername: isIP(host) ? "" : host.replace(/\.$/, ""),
    rejectUnauthorized: true,
    signal,
    headers: {
      "User-Agent": "inKarmaCRM-Monitor/1.0",
      Accept: "text/html,*/*",
      "Accept-Encoding": "gzip, deflate, br",
    },
  };
  return new Promise((resolve, reject) => {
    const req = request(url, options, resolve);
    req.on("error", reject);
    req.end();
  });
}

async function readPrefix(stream: NodeJS.ReadableStream & { destroy(): unknown }): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream) {
    const part = (chunk as Buffer).subarray(0, MAX_BODY_BYTES - length);
    chunks.push(part);
    length += part.length;
    if (length === MAX_BODY_BYTES) {
      stream.destroy();
      break;
    }
  }
  return Buffer.concat(chunks, length);
}

async function readBody(res: IncomingMessage, signal: AbortSignal): Promise<Buffer | null> {
  const raw = await readPrefix(res);
  if (!raw.length) return raw;
  const encoding = res.headers["content-encoding"]?.trim().toLowerCase();
  // A download cut short at the byte limit can still yield a useful prefix.
  const truncated = raw.length === MAX_BODY_BYTES;
  const zlibOpts = truncated ? { finishFlush: constants.Z_SYNC_FLUSH } : undefined;
  const decoder = encoding === "gzip" ? createGunzip(zlibOpts)
    : encoding === "deflate" ? createInflate(zlibOpts)
      : encoding === "br" ? createBrotliDecompress(truncated ? { finishFlush: constants.BROTLI_OPERATION_FLUSH } : undefined)
        : null;
  if (!decoder) return !encoding || encoding === "identity" ? raw : null;
  addAbortSignal(signal, decoder).end(raw);
  return readPrefix(decoder);
}

function errorPage(body: Buffer | null): string | null {
  if (!body) return null;
  const html = body.toString("utf8")
    .replace(/<(script|style|pre|code)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)|<!--[\s\S]*?(?:-->|$)/gi, "");
  const title = html.match(/<title\b[^<>]*>([^<]*)<\/title\s*>/i)?.[1].trim() ?? "";
  const small = body.length < MAX_SMALL_PAGE_BYTES;
  const lines = small
    ? html.replace(/<\/?(?:title|h[1-6]|p|div|br|li)\b[^<>]*>/gi, "\n")
      .replace(/<[^<>]*>/g, "").split(/\r?\n/).map((line) => line.trim()).join("\n")
    : "";
  for (const { scope, pattern, error } of ERROR_PAGE_MARKERS) {
    const source = scope === "title" ? title : scope === "small" ? lines : scope === "smallBody" && !small ? "" : html;
    if (pattern.test(source)) return error;
  }
  return null;
}

function readCertificate(res: IncomingMessage): Pick<SiteCheck, "sslExpiresAt" | "sslIssuer"> {
  const cert = res.socket instanceof TLSSocket ? res.socket.getPeerCertificate() : null;
  const expiry = cert?.valid_to ? Date.parse(cert.valid_to) : NaN;
  const issuer = cert?.issuer?.O || cert?.issuer?.CN;
  return {
    sslExpiresAt: Number.isFinite(expiry) ? new Date(expiry) : null,
    sslIssuer: Array.isArray(issuer) ? issuer.join(", ") : issuer ?? null,
  };
}

const HTTP_ERRORS: Partial<Record<number, string>> = {
  401: "accesso richiesto",
  403: "accesso negato",
  404: "pagina non trovata",
  429: "troppe richieste",
  500: "errore interno del server",
  502: "risposta non valida dal server",
  503: "servizio non disponibile",
  504: "il server non risponde in tempo",
};

const NETWORK_ERRORS: Record<string, string> = {
  ENOTFOUND: "Dominio inesistente (DNS)",
  EAI_AGAIN: "Ricerca del dominio non riuscita (DNS)",
  ENODATA: "Dominio inesistente (DNS)",
  ECONNREFUSED: "Connessione rifiutata",
  ECONNRESET: "Connessione interrotta",
  ETIMEDOUT: "Connessione scaduta",
};

const CERT_ERRORS: Record<string, string> = {
  CERT_HAS_EXPIRED: "Certificato SSL scaduto",
  CERT_NOT_YET_VALID: "Certificato SSL non ancora valido",
  ERR_TLS_CERT_ALTNAME_INVALID: "Certificato SSL non valido per questo dominio",
  DEPTH_ZERO_SELF_SIGNED_CERT: "Certificato SSL autofirmato",
  SELF_SIGNED_CERT_IN_CHAIN: "Certificato SSL autofirmato",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "Certificato SSL non verificabile",
  UNABLE_TO_GET_ISSUER_CERT: "Certificato SSL non verificabile",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "Certificato SSL non verificabile",
  CERT_REVOKED: "Certificato SSL revocato",
};

function classifyError(e: unknown): Pick<SiteCheck, "status" | "error"> {
  if (e instanceof SiteCheckError) return { status: e.status, error: e.message };
  const error = e as NodeJS.ErrnoException | undefined;
  // With dual-stack fallback Node may wrap the connection errors in an AggregateError.
  const code = error?.code ?? (e instanceof AggregateError ? e.errors[0]?.code : undefined);
  if (code && Object.hasOwn(CERT_ERRORS, code)) return { status: "errore", error: CERT_ERRORS[code] };
  if (code && Object.hasOwn(NETWORK_ERRORS, code)) return { status: "offline", error: NETWORK_ERRORS[code] };
  // i18n: data (stored in domain_check.error, Italian)
  return { status: "offline", error: "Il sito non risponde" };
}

function parseUrl(raw: string, base?: URL): URL {
  try {
    const url = new URL(raw, base);
    url.hash = "";
    return url;
  } catch {
    throw new SiteCheckError(base ? "Indirizzo del redirect non valido" : "Indirizzo del sito non valido");
  }
}

/** One HTTP(S) check of `url` (redirects followed, bounded time and body). Never throws. */
export async function checkSite(url: string, opts: CheckSiteOptions = {}): Promise<SiteCheck> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const now = opts.now ?? (() => performance.now());
  const controller = new AbortController();
  const result: SiteCheck = {
    status: "online", httpStatus: null, responseMs: null, error: null, finalUrl: null, sslExpiresAt: null, sslIssuer: null,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new SiteCheckError(`Il sito non risponde (timeout ${timeoutMs / 1000} s)`, "offline");
        controller.abort(error);
        reject(error);
      }, timeoutMs);
    });
    const check = async (): Promise<SiteCheck> => {
      const start = Number(now());
      let target = parseUrl(url);
      for (let redirects = 0; ; redirects++) {
        const res = await requestPage(target, opts, controller.signal);
        try {
          const status = res.statusCode ?? 0;
          const location = res.headers.location;
          if (REDIRECT_STATUSES.has(status) && location) {
            if (redirects === MAX_REDIRECTS) throw new SiteCheckError("Troppi redirect");
            target = parseUrl(location, target);
            continue;
          }
          result.httpStatus = status;
          result.responseMs = Math.max(0, Math.round(Number(now()) - start));
          result.finalUrl = target.href;
          Object.assign(result, readCertificate(res));
          if (status >= 400) {
            const detail = HTTP_ERRORS[status];
            // i18n: data (stored in domain_check.error, Italian)
            return { ...result, status: "errore", error: detail ? `Errore ${status} (${detail})` : `Errore ${status}` };
          }
          const error = errorPage(await readBody(res, controller.signal));
          return error ? { ...result, status: "errore", error } : result;
        } finally {
          res.destroy();
        }
      }
    };
    return await Promise.race([deadline, check()]);
  } catch (e) {
    return { ...result, ...classifyError(controller.signal.reason ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

type Domain = typeof domainName.$inferSelect;
const monitorUrl = (domain: Domain) => domain.monitorUrl ?? defaultMonitorUrl(domain.name);

/** How long the outage lasted, as raw data: the text is composed per recipient (`recoveryText`). */
function recoveryDuration(db: Pick<Db, "select">, domain: Domain, now: Date): { minutes: number; atLeast: boolean } {
  // siteStatusSince can change from HTTP error to offline within the same outage.
  const failures = db.select({ at: domainCheck.at }).from(domainCheck)
    .where(and(eq(domainCheck.domainId, domain.id), ne(domainCheck.status, "online")))
    .orderBy(desc(domainCheck.at), desc(sql`rowid`));
  const first = failures.limit(1).offset(Math.max(0, domain.siteFailures - 1)).get();
  const start = first?.at ?? domain.siteStatusSince ?? now;
  const minutes = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 60_000));
  return { minutes, atLeast: !first && minutes >= 1 };
}

/** "Controlla ora": checks one domain, records the check, updates the domain row and alerts. */
export async function checkDomainNow(
  db: Db, domainId: string, deps: Deps, check = checkSite,
): Promise<Domain | null> {
  const match = eq(domainName.id, domainId);
  const initial = db.select().from(domainName).where(match).get();
  if (!initial) return null;

  const url = monitorUrl(initial);
  // Checks are recorded at the time they STARTED, so their order is the order of what they saw:
  // a slow check (a timeout) that started before one already recorded is obsolete.
  const startedAt = deps.now();
  const result = await check(url);
  const now = deps.now();

  const out = db.transaction((tx): { row: Domain | null; notice?: NotifyPayload } => {
    const row = tx.select().from(domainName).where(match).get();
    if (!row) return { row: null };
    // A changed target makes a check already in flight obsolete.
    if (monitorUrl(row) !== url) return { row };
    if (row.siteCheckedAt && row.siteCheckedAt.getTime() > startedAt.getTime()) return { row };

    const online = result.status === "online";
    const siteFailures = online ? 0 : row.siteFailures + 1;
    let siteAlerted = online ? false : row.siteAlerted;
    let notice: NotifyPayload | undefined;
    if (row.monitorEnabled && ((!online && !row.siteAlerted) || (online && row.siteAlerted))) {
      const settings = getSettings(tx as unknown as Db).monitoring;
      const down = !online && siteFailures >= settings.downAfterFailures;
      if (down || (online && settings.alertOnRecovery)) {
        const { alertUserIds } = settings;
        const recipients = tx.select({ id: user.id }).from(user)
          .where(and(
            or(isNull(user.banned), eq(user.banned, false)),
            alertUserIds.length ? inArray(user.id, alertUserIds) : eq(user.role, "admin"),
          )).all();
        const customerId = row.customerId;
        const client = customerId === null ? undefined : tx.select({ name: customer.name, companyName: customer.companyName, kind: customer.kind })
          .from(customer).where(eq(customer.id, customerId)).get();
        const clientName: string | null = (client?.kind === "azienda" && client.companyName) || client?.name || null;
        const domain = displayDomainName(row.name);
        const outage = down ? null : recoveryDuration(tx, row, now);
        notice = {
          userIds: recipients.map(({ id }) => id),
          text: (locale) => {
            const t = tFor(notifyText, locale);
            const clientText = customerId === null ? t("site.noClient") : t("site.client", { name: clientName ?? t("site.clientUnknown") });
            return {
              title: down ? t("site.downTitle", { domain }) : t("site.upTitle", { domain }),
              // Stored check errors stay Italian; use a localized alert for Croatian recipients.
              body: down
                ? `${locale === "hr" && result.error ? `${t("site.downFallback")}: ${result.error}` : (result.error ?? t("site.downFallback"))} · ${clientText}`
                : `${recoveryMessage(outage!.minutes, locale, outage!.atLeast ? "siteAtLeast" : "site")} · ${clientText}`,
            };
          },
          url: `/domini/${row.id}`,
          tag: `site-${row.id}`,
        };
        if (down) siteAlerted = true;
      }
    }
    tx.insert(domainCheck).values({
      id: randomUUID(), domainId, at: startedAt, status: result.status, httpStatus: result.httpStatus,
      responseMs: result.responseMs, error: result.error,
    }).run();
    const updated = tx.update(domainName).set({
      siteStatus: result.status,
      siteHttpStatus: result.httpStatus,
      siteError: result.error,
      siteResponseMs: result.responseMs,
      siteCheckedAt: startedAt,
      siteStatusSince: row.siteStatus === result.status ? row.siteStatusSince ?? startedAt : startedAt,
      siteFailures,
      siteAlerted,
      sslExpiresAt: result.sslExpiresAt ?? row.sslExpiresAt,
      sslIssuer: result.sslIssuer ?? row.sslIssuer,
    }).where(match).returning().get();
    return { row: updated ?? null, notice };
  }, { behavior: "immediate" });

  if (out.notice) fireNotify(deps, out.notice);
  return out.row;
}
