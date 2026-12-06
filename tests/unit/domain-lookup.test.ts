import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupDomain } from "@/server/domain-lookup";
import { guessDnsProvider } from "@/server/domain-lookup/dns-providers";
import { lookupRdap, type RdapFetch } from "@/server/domain-lookup/rdap";
import { parseRegistryDate } from "@/server/domain-lookup/registry";
import { lookupWhois } from "@/server/domain-lookup/whois";
import { parseWhois } from "@/server/domain-lookup/whois-parse";

const fixture = (name: string) => readFileSync(new URL(`../fixtures/whois/${name}`, import.meta.url), "utf8");
const bootstrapUrl = "https://data.iana.org/rdap/dns.json";
const comRdap = "https://rdap.verisign.example/com/v1/domain/example.com";
const comReferral = "https://rdap.registrar.example/domain/example.com";
const comBootstrap = { services: [[["com"], ["http://rdap.verisign.example/", "https://rdap.verisign.example/com/v1/"]]] };

const noData = async () => { throw Object.assign(new Error("No records"), { code: "ENODATA" }); };
const emptyResolver = { resolveNs: noData, resolve4: noData, resolve6: noData, resolveMx: noData };

function mockFetch(responses: Record<string, () => Response | Promise<Response>>) {
  return vi.fn<RdapFetch>(async (url) => {
    const respond = responses[url];
    if (!respond) throw new Error(`Unexpected RDAP request: ${url}`);
    return respond();
  });
}

afterEach(() => vi.unstubAllEnvs());

describe("WHOIS parser", () => {
  it.each([
    ["com-thin", "Example Registrar, Inc.", "2000-03-10", "2027-03-10", "clientTransferProhibited", "ns1.example.com"],
    ["com-thick", "Example Registrar, Inc.", null, "2027-03-10", "clientTransferProhibited", "ns1.example.com"],
    ["it", "Example Italy S.p.A.", "2000-02-01", "2027-05-10", "ok", "dns.technorail.com"],
    ["eu", "Example Europe", null, null, null, "ns1.example.eu"],
    ["de", null, null, null, "connect", "ns1.example.de"],
    ["uk", "Example Hosting Ltd", "2010-05-10", "2027-05-10", "Registered until expiry date.", "ns1.example.co.uk"],
    ["org", "Example Foundation Registrar", "2000-08-03", "2027-08-03", "serverTransferProhibited", "ns1.example.org"],
  ])("reads the %s format", (name, registrar, creation, expiry, status, ns) => {
    const parsed = parseWhois(fixture(`${name}.txt`));
    expect(parsed.registrar).toBe(registrar);
    expect(parsed.registeredAt?.toISOString().slice(0, 10) ?? null).toBe(creation);
    expect(parsed.expiresAt?.toISOString().slice(0, 10) ?? null).toBe(expiry);
    expect(parsed.statuses).toEqual(status ? [status] : []);
    expect(parsed.nameservers[0]).toBe(ns);
    expect(parsed.nameservers).toHaveLength(2);
  });

  it.each(["com", "it", "eu", "de", "uk", "org"])("detects unregistered .%s names", (tld) => {
    expect(() => parseWhois(fixture(`${tld}-not-found.txt`))).toThrow(expect.objectContaining({ code: "not_found" }));
  });

  it.each(["2027-05-10", "2027-05-10Z", "2027-05-10T00:00:00", "2027-05-10 00:00:00",
    "10-May-2027", "10.05.2027", "2027/05/10", "2027.05.10", "2027-05-10T02:00:00+02:00",
  ])("parses %s as the reported instant", (text) => {
    expect(parseRegistryDate(text)?.toISOString()).toBe("2027-05-10T00:00:00.000Z");
  });

  it("rejects invalid dates, unknown payloads and rate limit messages", () => {
    expect(parseRegistryDate("31-Feb-2027")).toBeNull();
    expect(parseRegistryDate("2027-05-10 25:00:00")).toBeNull();
    expect(() => parseWhois("An unexpected server message")).toThrow(expect.objectContaining({ code: "parse" }));
    expect(() => parseWhois("% Query rate limit exceeded")).toThrow(expect.objectContaining({ code: "rate_limited" }));
  });
});

describe("registry selection", () => {
  it("deduplicates bootstrap requests and chooses the longest HTTPS suffix", async () => {
    const route = "https://uk.example/rdap/domain/example.co.uk";
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json({
        services: [[["uk"], ["https://other.example/"]], [["co.uk"], ["http://uk.example/", "https://uk.example/rdap"]]],
      }),
      [route]: () => Response.json({ objectClassName: "domain", status: ["active"] }),
    });
    const results = await Promise.all([lookupRdap("example.co.uk", fetch), lookupRdap("example.co.uk", fetch)]);
    expect(results[0].statuses).toEqual(["active"]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([bootstrapUrl, route, route]);
  });

  it("refreshes the cached RDAP bootstrap at 24 hours", async () => {
    const instant = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const fetch = mockFetch({ [bootstrapUrl]: () => Response.json({ services: [] }) });
      for (const ms of [0, 86_399_999, 86_400_000]) {
        instant.mockReturnValue(ms);
        await expect(lookupRdap("example.com", fetch)).rejects.toMatchObject({ code: "unsupported" });
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      instant.mockRestore();
    }
  });

  it("reads a nested registrar from one related RDAP response and gives live DNS priority", async () => {
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json(comBootstrap),
      [comRdap]: () => new Response(fixture("rdap-verisign.json")),
      [comReferral]: () => new Response(fixture("rdap-registrar.json")),
    });
    const whoisQuery = vi.fn(noData);
    const resolveNs = vi.fn(async () => ["BOB.NS.CLOUDFLARE.COM.", "ann.ns.cloudflare.com", "bob.ns.cloudflare.com"]);
    const result = await lookupDomain("https://www.EXAMPLE.COM/page", {
      fetch, whoisQuery, resolver: {
        ...emptyResolver,
        resolveNs,
        resolve4: async () => ["192.0.2.1"],
        resolveMx: async () => [
          { exchange: "MAIL2.EXAMPLE.COM.", priority: 20 },
          { exchange: "MAIL1.EXAMPLE.COM.", priority: 10 },
        ],
      },
    });
    expect(result).toMatchObject({
      source: "rdap",
      registrar: "Example Registrar, Inc.",
      registeredAt: new Date("2000-03-10T05:00:00Z"),
      expiresAt: new Date("2027-03-10T05:00:00Z"),
      nameservers: ["ann.ns.cloudflare.com", "bob.ns.cloudflare.com"],
      statuses: ["client transfer prohibited"],
      dnsProvider: "Cloudflare",
      dns: { a: ["192.0.2.1"], mx: [{ exchange: "mail1.example.com", priority: 10 }, { exchange: "mail2.example.com", priority: 20 }] },
    });
    expect(result.dns).not.toHaveProperty("aaaa");
    expect(resolveNs).toHaveBeenCalledWith("example.com.");
    expect(whoisQuery).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([bootstrapUrl, comRdap, comReferral]);
    expect(fetch.mock.calls[1][1]).toMatchObject({ headers: { Accept: "application/rdap+json" }, redirect: "manual" });
  });

  it("falls back to WHOIS on RDAP failure and follows one registrar referral", async () => {
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json(comBootstrap),
      [comRdap]: () => new Response(null, { status: 503 }),
    });
    const whoisQuery = vi.fn(async (server: string) => {
      if (server === "whois.iana.org") return "whois: whois.registry.example\n";
      if (server === "whois.registry.example") return fixture("com-thin.txt");
      return fixture("com-thick.txt") + "\nRegistrar WHOIS Server: another.registrar.example\n";
    });
    const deps = { fetch, whoisQuery, resolver: emptyResolver };
    const result = await lookupDomain("example.com", deps);
    expect(result).toMatchObject({
      source: "whois", expiresAt: new Date("2027-03-10T05:00:00Z"),
      nameservers: ["ns1.example.com", "ns2.example.com"],
    });
    expect(whoisQuery.mock.calls).toEqual([
      ["whois.iana.org", "com"],
      ["whois.registry.example", "example.com"],
      ["whois.registrar.example", "example.com"],
    ]);
    await lookupDomain("example.com", deps);
    expect(whoisQuery.mock.calls.filter(([host]) => host === "whois.iana.org")).toHaveLength(1);
  });

  it.each([
    ["esempio.it", "whois.nic.it", "esempio.it", "it"],
    ["beispiel.de", "whois.registry.example", "-T dn,ace beispiel.de", "de"],
    ["example.jp", "whois.registry.example", "example.jp/e", "org"],
  ])("uses the registry query format for %s", async (name, host, question, file) => {
    const query = vi.fn(async (server: string) => server === "whois.iana.org"
      ? "whois: whois.registry.example\n" : fixture(`${file}.txt`));
    await lookupWhois(name, query);
    expect(query).toHaveBeenLastCalledWith(host, question);
    expect(query).toHaveBeenCalledTimes(name.endsWith(".it") ? 1 : 2);
  });

  it.each([
    [404, "not_found", 0],
    [429, "rate_limited", 1],
  ])("handles RDAP status %s", async (status, code, referralRequests) => {
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json(comBootstrap),
      [comRdap]: () => new Response(null, { status }),
    });
    const whoisQuery = vi.fn(async () => "No WHOIS server");
    await expect(lookupDomain("example.com", { fetch, whoisQuery, resolver: emptyResolver })).rejects.toMatchObject({ code });
    expect(whoisQuery).toHaveBeenCalledTimes(referralRequests);
  });

  it("maps a timeout to LookupError when WHOIS is unavailable", async () => {
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json(comBootstrap),
      [comRdap]: async () => { throw new DOMException("The operation timed out", "TimeoutError"); },
    });
    const whoisQuery = vi.fn(async () => "No WHOIS server");
    await expect(lookupDomain("example.com", { fetch, whoisQuery, resolver: emptyResolver })).rejects.toMatchObject({
      code: "timeout", message: "Il registro non risponde (timeout)",
    });
    expect(fetch.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects a redirect to a local IP", async () => {
    const fetch = mockFetch({
      [bootstrapUrl]: () => Response.json(comBootstrap),
      [comRdap]: () => Response.redirect("https://127.0.0.1/"),
    });
    await expect(lookupRdap("example.com", fetch)).rejects.toMatchObject({ code: "network" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not use the network when turned off", async () => {
    vi.stubEnv("DOMAIN_LOOKUP", "off");
    const fetch = mockFetch({});
    const whoisQuery = vi.fn(noData);
    const resolveNs = vi.fn(noData);
    await expect(lookupDomain("example.com", { fetch, whoisQuery, resolver: { ...emptyResolver, resolveNs } }))
      .rejects.toMatchObject({ message: "Ricerca WHOIS disattivata" });
    expect(fetch).not.toHaveBeenCalled();
    expect(whoisQuery).not.toHaveBeenCalled();
    expect(resolveNs).not.toHaveBeenCalled();
  });
});

describe("DNS provider inference", () => {
  it.each([
    [["JO.NS.CLOUDFLARE.COM."], "Cloudflare"],
    [["ns1.awsdns-03.co.uk"], "Amazon Route 53"],
    [["ns1050.ui-dns.biz"], "IONOS"],
    [["ns1.th.seeweb.it"], "Tophost"],
    [["ns1.cloudflare.com.other.net"], "other.net"],
    [["ns1.servers.custom.co.uk"], "custom.co.uk"],
    [["ns1.my-agency.it"], "my-agency.it"],
    [[], null],
  ])("uses DNS label boundaries in %j", (ns, provider) => {
    expect(guessDnsProvider(ns)).toBe(provider);
  });
});
