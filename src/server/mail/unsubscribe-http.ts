/**
 * The one-click unsubscribe POST (RFC 8058): the only request the CRM makes to a URL chosen by a
 * stranger, so it is guarded against SSRF (docs/posta/DESIGN.md «One-click sicuro»): https on port
 * 443 only, every resolved address must be public, the connection goes to the vetted address (no DNS
 * rebinding), no redirects, no cookies, a 10 s limit.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest, type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import { BlockList, isIP, type LookupFunction } from "node:net";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";

// Italian reference texts of the thrown errors (which also carry a ref to the same catalog keys).
const italian = tFor(mailErrors, "it");
export const UNSAFE_URL = italian("unsubscribe.unsafeUrl");
export const REDIRECTED = italian("unsubscribe.redirected");
export const UNREACHABLE = italian("unsubscribe.unreachable");
export const UNKNOWN_HOST = italian("unsubscribe.unknownHost");

const BODY = "List-Unsubscribe=One-Click";
const USER_AGENT = "unsubscribe-client/1.0";
const TIMEOUT_MS = 10_000;

const blocked4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // unspecified, «this network»
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved and broadcast
] as const) {
  blocked4.addSubnet(network, prefix, "ipv4");
}

// IPv6 is the other way round: only global unicast is allowed, which already leaves out ::, ::1,
// IPv4-mapped, NAT64, ULA fc00::/7, link-local and multicast; then the special blocks inside it.
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
blocked6.addSubnet("2001::", 23, "ipv6"); // IETF protocol assignments, Teredo
blocked6.addSubnet("2001:db8::", 32, "ipv6"); // documentation
blocked6.addSubnet("2002::", 16, "ipv6"); // 6to4: carries an IPv4 address
blocked6.addSubnet("3fff::", 20, "ipv6"); // documentation

export function isPublicAddress(address: string): boolean {
  if (address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, "ipv4");
  if (family === 6) return global6.check(address, "ipv6") && !blocked6.check(address, "ipv6");
  return false;
}

export type ResolvedAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export type PinnedTarget = {
  url: URL;
  /** Hostname without IPv6 brackets. */
  hostname: string;
  /** The only address the connection may use. */
  address: string;
  family: 4 | 6;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
};
export type PinnedFetch = (target: PinnedTarget) => Promise<{ status: number }>;

type Requester = (options: RequestOptions, onResponse: (res: IncomingMessage) => void) => ClientRequest;

/** `https.request` whose DNS lookup can only answer the vetted address. */
export function pinnedHttpsFetch(request: Requester = httpsRequest): PinnedFetch {
  return ({ url, hostname, address, family, headers, body, signal }) =>
    new Promise((resolve, reject) => {
      const lookup = ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
        if (options?.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      }) as unknown as LookupFunction;
      const req = request(
        {
          method: "POST",
          hostname,
          port: 443,
          path: `${url.pathname}${url.search}`,
          headers,
          ...(isIP(hostname) ? {} : { servername: hostname }),
          lookup,
          agent: false,
          signal,
        },
        (res) => {
          // only the status matters: the body is never read, and a server that keeps it coming
          // (or never ends it) must not hold the socket open
          res.on("error", () => {});
          resolve({ status: res.statusCode ?? 0 });
          res.destroy();
        },
      );
      req.on("error", reject);
      req.end(body);
    });
}

export type OneClickOptions = { fetch?: PinnedFetch; resolve?: Resolver; timeoutMs?: number };

const resolveAll: Resolver = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

/** Sends the one-click POST. Resolves on a 2xx answer; otherwise throws a `UserError` to show. */
export async function oneClickUnsubscribe(url: string, options: OneClickOptions = {}): Promise<{ status: number }> {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw userError(mailErrors, "unsubscribe.unsafeUrl");
  }
  if (target.protocol !== "https:" || target.username || target.password || (target.port && target.port !== "443")) {
    throw userError(mailErrors, "unsubscribe.unsafeUrl");
  }
  const hostname = target.hostname.replace(/^\[|\]$/g, "");

  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(userError(mailErrors, "unsubscribe.unreachable"));
    }, options.timeoutMs ?? TIMEOUT_MS);
  });
  const run = async () => {
    let addresses: ResolvedAddress[];
    const literal = isIP(hostname);
    if (literal) addresses = [{ address: hostname, family: literal }];
    else {
      try {
        addresses = await (options.resolve ?? resolveAll)(hostname);
      } catch {
        throw userError(mailErrors, "unsubscribe.unknownHost");
      }
    }
    if (addresses.length === 0) throw userError(mailErrors, "unsubscribe.unknownHost");
    // one private address among public ones is already enough to refuse
    if (!addresses.every((a) => isPublicAddress(a.address))) throw userError(mailErrors, "unsubscribe.unsafeUrl");
    const chosen = addresses.find((a) => isIP(a.address) === 4) ?? addresses[0];
    if (abort.signal.aborted) throw userError(mailErrors, "unsubscribe.unreachable");

    let status: number;
    try {
      ({ status } = await (options.fetch ?? pinnedHttpsFetch())({
        url: target,
        hostname,
        address: chosen.address,
        family: isIP(chosen.address) as 4 | 6,
        headers: {
          Host: target.host,
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": String(Buffer.byteLength(BODY)),
          "User-Agent": USER_AGENT,
        },
        body: BODY,
        signal: abort.signal,
      }));
    } catch {
      throw userError(mailErrors, "unsubscribe.unreachable");
    }
    if (status >= 300 && status < 400) throw userError(mailErrors, "unsubscribe.redirected");
    if (status < 200 || status >= 300) {
      throw userError(mailErrors, "unsubscribe.refused", { status });
    }
    return { status };
  };
  try {
    return await Promise.race([run(), expired]);
  } finally {
    // the signal stays armed only for the request itself: the answer, if any, is already here
    clearTimeout(timer);
  }
}
