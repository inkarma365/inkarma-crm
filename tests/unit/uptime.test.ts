import { EventEmitter, once } from "node:events";
import { createServer, IncomingMessage, request, type ClientRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Socket, type AddressInfo } from "node:net";
import { TLSSocket, type PeerCertificate } from "node:tls";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkSite } from "@/server/uptime";

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  return { ...actual, request: vi.fn(actual.request) };
});

vi.mock("node:https", () => ({ request: vi.fn() }));

const privateOptions = {
  allowPrivate: true,
  lookup: vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]),
};
const base = "http://example.test:8080";
const article = "<h1>Come risolvere gli errori PHP</h1><p>Un messaggio come «Fatal error:» indica che PHP si è fermato.</p><pre><b>Fatal error</b>: esempio</pre>";
const wpError = "<h1>Error establishing a database connection</h1>";
const encoders: Record<string, typeof gzipSync> = { "/gzip": gzipSync, "/deflate": deflateSync, "/br": brotliCompressSync };
const server = createServer((req, res) => {
  const url = new URL(req.url!, base);
  if (url.pathname === "/headers") {
    res.statusCode = req.headers.host?.startsWith("example.test:")
      && req.headers["user-agent"] === "inKarmaCRM-Monitor/1.0"
      && req.headers.accept === "text/html,*/*"
      && req.headers["accept-encoding"] === "gzip, deflate, br" ? 200 : 400;
  }
  if (url.pathname === "/slow") return;
  if (url.pathname === "/slow-body") {
    res.writeHead(200).flushHeaders();
    return;
  }
  if (url.pathname === "/redirect") {
    const remaining = Number(url.searchParams.get("n"));
    res.writeHead(301, { Location: remaining > 1 ? `/redirect?n=${remaining - 1}` : "/headers" }).end();
    return;
  }
  if (url.pathname === "/private-redirect") {
    res.writeHead(302, { Location: "http://127.0.0.1:8080/headers" }).end();
    return;
  }
  if (url.pathname === "/404" || url.pathname === "/503") {
    res.writeHead(Number(url.pathname.slice(1))).end();
    return;
  }
  const encoder = encoders[url.pathname];
  if (encoder) {
    res.setHeader("Content-Encoding", url.pathname.slice(1));
    res.end(encoder(Buffer.from(wpError)));
    return;
  }
  if (url.pathname === "/big-gzip") {
    res.setHeader("Content-Encoding", "gzip");
    res.end(gzipSync(Buffer.from("a".repeat(1024 * 1024) + "<b>Fatal error</b>: boom")));
    return;
  }
  if (url.pathname === "/large") {
    res.write("a".repeat(256 * 1024));
    return;
  }
  if (url.pathname === "/wordpress") res.end(wpError);
  else if (url.pathname === "/php") res.end("<b>Fatal error</b>: Uncaught Error in index.php");
  else res.end(article);
});

beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const actual = await vi.importActual<typeof import("node:http")>("node:http");
  // Use an ephemeral listener even when the allowed monitor ports are already occupied.
  const forward = ((url: URL, options: Parameters<typeof request>[1], callback: Parameters<typeof request>[2]) =>
    actual.request(url, { ...options, port }, callback)) as typeof request;
  vi.mocked(request).mockImplementation(forward);
});

afterAll(async () => {
  server.close();
  await once(server, "close");
});

describe("checkSite", () => {
  it("uses the verified DNS result and follows relative redirects up to five times", async () => {
    privateOptions.lookup.mockClear();
    const now = vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(135);
    expect(await checkSite(`${base}/redirect?n=5`, { ...privateOptions, now })).toMatchObject({
      status: "online", httpStatus: 200, responseMs: 35, finalUrl: `${base}/headers`, error: null,
    });
    expect(privateOptions.lookup).toHaveBeenCalledTimes(6);
    expect(privateOptions.lookup).toHaveBeenLastCalledWith("example.test", { all: true });
    expect(await checkSite(`${base}/redirect?n=6`, privateOptions)).toMatchObject({
      status: "errore", error: "Troppi redirect",
    });
  });

  it.each([
    ["/404", 404, "Errore 404 (pagina non trovata)"],
    ["/503", 503, "Errore 503 (servizio non disponibile)"],
    ["/wordpress", 200, "Errore del database (WordPress)"],
    ["/php", 200, "Errore PHP"],
    ["/gzip", 200, "Errore del database (WordPress)"],
    ["/deflate", 200, "Errore del database (WordPress)"],
    ["/br", 200, "Errore del database (WordPress)"],
  ])("detects errors on %s", async (path, httpStatus, error) => {
    expect(await checkSite(base + path, privateOptions)).toMatchObject({ status: "errore", httpStatus, error });
  });

  it("keeps an article about PHP errors online and caps both wire and inflated bytes", async () => {
    for (const path of ["/article", "/large", "/big-gzip"]) {
      expect(await checkSite(base + path, { ...privateOptions, timeoutMs: 1000 })).toMatchObject({ status: "online" });
    }
  });

  it.each(["/slow", "/slow-body"])("uses a single deadline for %s", async (path) => {
    expect(await checkSite(base + path, { ...privateOptions, timeoutMs: 100 })).toMatchObject({
      status: "offline", error: "Il sito non risponde (timeout 0.1 s)",
    });
  });

  it("bounds DNS and skips a connection when resolution finishes after the deadline", async () => {
    const pending = Promise.withResolvers<{ address: string; family: number }[]>();
    vi.mocked(request).mockClear();
    const result = await checkSite(base, { timeoutMs: 20, lookup: () => pending.promise });
    expect(result).toMatchObject({ status: "offline", error: expect.stringContaining("timeout") });
    pending.resolve([{ address: "8.8.8.8", family: 4 }]);
    await new Promise(setImmediate);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["127.0.0.1", "10.0.0.3", "100.64.0.1", "169.254.169.254", "224.1.1.1",
    "[::1]", "[fe80::1]", "[::ffff:808:808]", "[fc00::1]"])("blocks literal %s", async (ip) => {
    vi.mocked(request).mockClear();
    expect(await checkSite(`http://${ip}:8080/`)).toMatchObject({
      status: "errore", error: "Indirizzo non consentito (rete privata)",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("blocks private DNS answers, including a mixed public/private set", async () => {
    expect(await checkSite(base, { lookup: privateOptions.lookup })).toMatchObject({
      status: "errore", error: "Indirizzo non consentito (rete privata)",
    });
    expect(await checkSite(base, { lookup: async () => [
      { address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 },
    ] })).toMatchObject({ status: "errore", error: "Indirizzo non consentito (rete privata)" });
  });

  it("rechecks the address of a redirect from a public host", async () => {
    const forward = vi.mocked(request).getMockImplementation()!;
    // Keep the first hop on the local server while exercising the public-address validation.
    const localFirstHop = ((url: URL, options: Parameters<typeof request>[1], callback: Parameters<typeof request>[2]) =>
      forward(new URL(url.pathname, "http://127.0.0.1:8080"), options, callback)) as typeof request;
    vi.mocked(request).mockClear().mockImplementationOnce(localFirstHop);
    expect(await checkSite(`${base}/private-redirect`, {
      lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    })).toMatchObject({ status: "errore", error: "Indirizzo non consentito (rete privata)" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps TLS verification on, sends the domain as SNI, and reads the final certificate", async () => {
    const hostname = "example.test";
    const socket = new TLSSocket(new Socket());
    vi.spyOn(socket, "getPeerCertificate").mockReturnValue({
      valid_to: "Jan 15 00:00:00 2027 GMT", issuer: { O: "Test CA", CN: "Certificato di prova" },
    } as PeerCertificate);
    vi.mocked(httpsRequest).mockImplementationOnce(((_url, _options, callback) => {
      const response = new IncomingMessage(socket);
      response.statusCode = 200;
      response.push(null);
      return Object.assign(new EventEmitter(), { end: () => callback?.(response) }) as unknown as ClientRequest;
    }) as typeof httpsRequest);
    expect(await checkSite(`https://${hostname}/`, privateOptions)).toMatchObject({
      status: "online", sslExpiresAt: new Date("2027-01-15"), sslIssuer: "Test CA",
    });
    expect(httpsRequest).toHaveBeenLastCalledWith(expect.any(URL), expect.objectContaining({
      servername: hostname, rejectUnauthorized: true, lookup: expect.any(Function),
    }), expect.any(Function));
  });

  it.each([
    ["CERT_HAS_EXPIRED", "Certificato SSL scaduto"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "Certificato SSL non valido per questo dominio"],
    ["DEPTH_ZERO_SELF_SIGNED_CERT", "Certificato SSL autofirmato"],
    ["SELF_SIGNED_CERT_IN_CHAIN", "Certificato SSL autofirmato"],
    ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "Certificato SSL non verificabile"],
  ])("classifies TLS error %s", async (code, error) => {
    vi.mocked(httpsRequest).mockImplementationOnce(() => {
      const req = new EventEmitter();
      return Object.assign(req, {
        end: () => req.emit("error", Object.assign(new Error(code), { code })),
      }) as unknown as ClientRequest;
    });
    expect(await checkSite("https://example.test/", privateOptions)).toMatchObject({
      status: "errore", error, sslExpiresAt: null, sslIssuer: null,
    });
  });

  it("rejects other schemes and ports before DNS", async () => {
    privateOptions.lookup.mockClear();
    expect(await checkSite("ftp://example.test", privateOptions)).toMatchObject({
      status: "errore", error: "Protocollo non consentito (usa HTTP o HTTPS)",
    });
    expect(await checkSite("http://example.test:81", privateOptions)).toMatchObject({
      status: "errore", error: "Porta non consentita",
    });
    expect(privateOptions.lookup).not.toHaveBeenCalled();
  });
});
