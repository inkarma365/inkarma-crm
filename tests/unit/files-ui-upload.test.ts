import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  MAX_PARALLEL_CHUNKS,
  MAX_PARALLEL_FILES,
  SpeedMeter,
  UploadManager,
  chunkBounds,
  chunkCount,
  etaSeconds,
  failureMessage,
  isActiveUpload,
  isRetryableStatus,
  overallProgress,
  retryDelayMs,
  type HttpResult,
  type UploadDeps,
  type UploadItem,
} from "@/components/files/upload-engine";

describe("pieces", () => {
  it("counts the pieces of a file", () => {
    expect(chunkCount(0)).toBe(0);
    expect(chunkCount(1)).toBe(1);
    expect(chunkCount(CHUNK_SIZE)).toBe(1);
    expect(chunkCount(CHUNK_SIZE + 1)).toBe(2);
    expect(chunkCount(25, 10)).toBe(3);
    expect(chunkCount(-5)).toBe(0);
    expect(chunkCount(Number.NaN)).toBe(0);
    expect(chunkCount(10, 0)).toBe(0);
  });
  it("gives the byte range of each piece, the last one shorter", () => {
    expect(chunkBounds(0, 25, 10)).toEqual({ start: 0, end: 10 });
    expect(chunkBounds(1, 25, 10)).toEqual({ start: 10, end: 20 });
    expect(chunkBounds(2, 25, 10)).toEqual({ start: 20, end: 25 });
    expect(chunkBounds(9, 25, 10)).toEqual({ start: 25, end: 25 }); // past the end: empty, never negative
  });
  it("covers the file exactly once", () => {
    const size = 12345;
    const total = chunkCount(size, 1000);
    let covered = 0;
    for (let i = 0; i < total; i++) {
      const b = chunkBounds(i, size, 1000);
      expect(b.start).toBe(covered);
      covered = b.end;
    }
    expect(covered).toBe(size);
  });
});

describe("retries", () => {
  it("waits 1, 2, 4, then at most 8 seconds", () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000, 8000, 8000]);
    expect(retryDelayMs(0)).toBe(1000);
  });
  it("retries only transient statuses", () => {
    for (const s of [0, 408, 425, 429, 500, 502, 503, 507]) expect(isRetryableStatus(s), String(s)).toBe(true);
    for (const s of [200, 400, 401, 403, 404, 409, 413]) expect(isRetryableStatus(s), String(s)).toBe(false);
  });
  it("words failures in Italian, preferring the server's own text", () => {
    expect(failureMessage({ status: 413, body: { error: "File troppo grande per questo archivio" } })).toBe("File troppo grande per questo archivio");
    expect(failureMessage({ status: 0, body: null })).toBe("Connessione interrotta");
    expect(failureMessage({ status: 401, body: null })).toMatch(/accedi/);
    expect(failureMessage({ status: 404, body: {} })).toMatch(/riprova/);
    expect(failureMessage({ status: 413, body: null })).toMatch(/troppo grande/);
    expect(failureMessage({ status: 507, body: null })).toMatch(/Spazio/);
    expect(failureMessage({ status: 500, body: "html" })).toBe("Caricamento non riuscito (errore 500)");
    expect(failureMessage({ status: 500, body: { error: "" } })).toBe("Caricamento non riuscito (errore 500)");
  });
});

describe("speed, time left, progress", () => {
  it("measures the speed over the sliding window", () => {
    const m = new SpeedMeter(5000);
    expect(m.bytesPerSecond()).toBe(0);
    m.sample(0, 0);
    expect(m.bytesPerSecond()).toBe(0);
    m.sample(1000, 1000);
    m.sample(2000, 2000);
    expect(m.bytesPerSecond()).toBe(1000);
    // the old, slow part drops out of the window
    m.sample(7000, 22000);
    m.sample(8000, 32000);
    expect(m.bytesPerSecond()).toBeGreaterThan(1000);
  });
  it("never reports a negative speed when a piece restarts", () => {
    const m = new SpeedMeter();
    m.sample(0, 0);
    m.sample(1000, 5000);
    m.sample(2000, 1000); // a failed piece took its bytes back
    expect(m.bytesPerSecond()).toBe(0);
    m.sample(3000, 3000);
    expect(m.bytesPerSecond()).toBe(2000);
  });
  it("tells the time left", () => {
    expect(etaSeconds(1000, 100)).toBe(10);
    expect(etaSeconds(0, 100)).toBe(0);
    expect(etaSeconds(1000, 0)).toBeNull();
    expect(etaSeconds(-1, 100)).toBeNull();
  });
  it("sums the overall progress", () => {
    const it = (size: number, sentBytes: number, status: UploadItem["status"]) => ({ size, sentBytes, status });
    expect(overallProgress([])).toBe(0);
    expect(overallProgress([it(100, 50, "in_corso")])).toBe(0.5);
    expect(overallProgress([it(100, 100, "completato"), it(100, 0, "in_coda")])).toBe(0.5);
    expect(overallProgress([it(100, 0, "completato"), it(100, 0, "in_coda")])).toBe(0.5); // completed counts fully
    expect(overallProgress([it(100, 500, "in_corso")])).toBe(1); // never above 1
    expect(overallProgress([it(100, 10, "annullato"), it(100, 100, "completato")])).toBe(1); // cancelled ones are ignored
    expect(overallProgress([it(0, 0, "completato")])).toBe(1); // only empty files, all done
    expect(overallProgress([it(0, 0, "in_coda")])).toBe(0);
  });
  it("knows which uploads are still going", () => {
    expect(isActiveUpload({ status: "in_coda" })).toBe(true);
    expect(isActiveUpload({ status: "in_corso" })).toBe(true);
    for (const status of ["completato", "errore", "annullato"] as const) expect(isActiveUpload({ status })).toBe(false);
  });
});

// ---- UploadManager with a fake server ----

type Call = { method: string; url: string; body?: unknown };
type Gate = { release: (r?: HttpResult) => void };

/**
 * A scripted network: every call is logged; `chunk` and `request` answer by default with success.
 * `holdChunks` makes pieces wait until the test releases them (to observe concurrency).
 */
function fakeNet(
  opts: {
    chunk?: (url: string, attempt: number) => HttpResult;
    complete?: (n: number) => HttpResult;
    create?: (n: number) => HttpResult;
    holdChunks?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const attempts = new Map<string, number>();
  const gates: Gate[] = [];
  let inflight = 0;
  let maxInflight = 0;
  let creates = 0;
  let completes = 0;
  let clock = 0;
  let sessionSeq = 0;

  const deps: UploadDeps = {
    now: () => clock,
    async sleep(ms, signal) {
      sleeps.push(ms);
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      clock += ms;
    },
    async request(method, url, o) {
      calls.push({ method, url, body: o?.json });
      if (method === "DELETE") return { status: 204, body: null };
      if (url.endsWith("/complete")) {
        completes++;
        return opts.complete?.(completes) ?? { status: 200, body: { path: `Dest/${url.split("/").at(-2)}.bin`, name: "x" } };
      }
      creates++;
      return opts.create?.(creates) ?? { status: 200, body: { uploadId: `s${++sessionSeq}`, chunkSize: 10, totalChunks: 0, name: "x" } };
    },
    async sendChunk(url, _blob, o) {
      calls.push({ method: "PUT", url });
      const n = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, n);
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        if (opts.holdChunks) {
          const r = await new Promise<HttpResult>((resolve, reject) => {
            gates.push({ release: (v) => resolve(v ?? { status: 200, body: { received: 1, total: 1 } }) });
            o.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          });
          return r;
        }
        o.onProgress(1);
        return opts.chunk?.(url, n) ?? { status: 200, body: { received: 1, total: 1 } };
      } finally {
        inflight--;
      }
    },
  };
  return {
    deps,
    calls,
    sleeps,
    gates,
    advance: (ms: number) => (clock += ms),
    stats: () => ({ maxInflight, creates, completes }),
    puts: () => calls.filter((c) => c.method === "PUT").map((c) => c.url),
  };
}

const file = (name: string, size: number) => new File([new Uint8Array(size)], name);
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const target = { storage: "locale" as const, dir: "Clienti" };
const item = (m: UploadManager, id: string) => m.getSnapshot().find((i) => i.id === id)!;

describe("UploadManager", () => {
  it("uploads a file in pieces and completes it", async () => {
    const net = fakeNet();
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a.bin", 25)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "completato", sentBytes: 25, path: "Dest/s1.bin", error: null });
    // the session is opened with the target, then 3 pieces of 10/10/5 bytes (the server's chunk size), then complete
    expect(net.calls[0]).toEqual({ method: "POST", url: "/api/drive/upload", body: { storage: "locale", dir: "Clienti", name: "a.bin", size: 25 } });
    expect(net.puts().sort()).toEqual(["/api/drive/upload/s1?index=0", "/api/drive/upload/s1?index=1", "/api/drive/upload/s1?index=2"]);
    expect(net.calls.at(-1)).toMatchObject({ method: "POST", url: "/api/drive/upload/s1/complete" });
    expect(m.hasActive()).toBe(false);
  });

  it("goes straight to complete for an empty file", async () => {
    const net = fakeNet();
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("vuoto.txt", 0)], target);
    await settle();
    expect(item(m, id).status).toBe("completato");
    expect(net.puts()).toEqual([]);
    expect(net.stats().completes).toBe(1);
  });

  it("sends at most 3 pieces of a file at the same time", async () => {
    const net = fakeNet({ holdChunks: true });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("big.bin", 100)], target); // 10 pieces
    await settle();
    expect(net.gates).toHaveLength(MAX_PARALLEL_CHUNKS);
    expect(item(m, id).status).toBe("in_corso");
    // every released piece lets the next one go, never more than 3 together
    for (let i = 0; i < 10; i++) {
      net.gates[i]?.release();
      await settle();
    }
    expect(net.stats().maxInflight).toBe(MAX_PARALLEL_CHUNKS);
    expect(net.puts()).toHaveLength(10);
    expect(item(m, id).status).toBe("completato");
  });

  it("uploads at most 2 files together, the others wait in the queue", async () => {
    const net = fakeNet({ holdChunks: true });
    const m = new UploadManager(net.deps, { maxChunks: 1 });
    const ids = m.add([file("1", 10), file("2", 10), file("3", 10)], target);
    await settle();
    expect(m.getSnapshot().map((i) => i.status)).toEqual(["in_corso", "in_corso", "in_coda"]);
    expect(net.stats().creates).toBe(MAX_PARALLEL_FILES);
    expect(m.hasActive()).toBe(true);
    net.gates[0].release();
    await settle();
    expect(item(m, ids[0]).status).toBe("completato");
    expect(item(m, ids[2]).status).toBe("in_corso"); // the third started when a slot freed up
    net.gates[1].release();
    net.gates[2].release();
    await settle();
    expect(m.getSnapshot().every((i) => i.status === "completato")).toBe(true);
  });

  it("retries a failed piece with a growing wait and then succeeds", async () => {
    const net = fakeNet({ chunk: (_u, n) => (n < 3 ? { status: 503, body: null } : { status: 200, body: {} }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id).status).toBe("completato");
    expect(net.sleeps).toEqual([1000, 2000]);
    expect(net.puts()).toHaveLength(3);
  });

  it("retries a piece answered 400 (the server's 'riprova') as well", async () => {
    const net = fakeNet({ chunk: (_u, n) => (n === 1 ? { status: 400, body: { error: "Riprova" } } : { status: 200, body: {} }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id).status).toBe("completato");
    expect(net.sleeps).toEqual([1000]);
  });

  it("fails after 3 retries (4 attempts) with the Italian message", async () => {
    const net = fakeNet({ chunk: () => ({ status: 0, body: null }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "errore", error: "Connessione interrotta", retrying: 0 });
    expect(net.puts()).toHaveLength(4);
    expect(net.sleeps).toEqual([1000, 2000, 4000]);
    expect(m.hasActive()).toBe(false);
  });

  it("does not retry a final error", async () => {
    const net = fakeNet({ chunk: () => ({ status: 413, body: null }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "errore", error: "Il file è troppo grande" });
    expect(net.puts()).toHaveLength(1);
    expect(net.sleeps).toEqual([]);
  });

  it("retries opening the session on a transient error, and shows the server's message on a final one", async () => {
    const net = fakeNet({ create: (n) => (n === 1 ? { status: 502, body: null } : { status: 200, body: { uploadId: "ok", chunkSize: 10 } }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id).status).toBe("completato");
    expect(net.sleeps).toEqual([1000]);

    const refused = fakeNet({ create: () => ({ status: 403, body: { error: "Cartella non consentita" } }) });
    const m2 = new UploadManager(refused.deps);
    const [id2] = m2.add([file("a", 5)], target);
    await settle();
    expect(item(m2, id2)).toMatchObject({ status: "errore", error: "Cartella non consentita" });
  });

  it("a failed piece stops the others; retry resumes from the pieces already stored", async () => {
    let failPiece2 = true;
    const net = fakeNet({
      chunk: (u) => (failPiece2 && u.endsWith("index=2") ? { status: 413, body: null } : { status: 200, body: {} }),
    });
    const m = new UploadManager(net.deps, { maxChunks: 1 });
    const [id] = m.add([file("a", 35)], target); // 4 pieces, one at a time
    await settle();
    expect(item(m, id)).toMatchObject({ status: "errore", sentBytes: 20 });
    const before = net.puts().length;
    failPiece2 = false;
    m.retry(id);
    await settle();
    expect(item(m, id).status).toBe("completato");
    // same session, only pieces 2 and 3 are sent again
    expect(net.stats().creates).toBe(1);
    expect(net.puts().slice(before)).toEqual(["/api/drive/upload/s1?index=2", "/api/drive/upload/s1?index=3"]);
  });

  it("opens a new session when the server forgot the old one (404)", async () => {
    let first = true;
    const net = fakeNet({
      chunk: (u) => {
        if (first && u.includes("/s1?")) {
          first = false;
          return { status: 404, body: null };
        }
        return { status: 200, body: {} };
      },
    });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "errore", error: "Caricamento scaduto: riprova dall'inizio" });
    m.retry(id);
    await settle();
    expect(item(m, id).status).toBe("completato");
    expect(net.stats().creates).toBe(2);
    expect(net.puts().at(-1)).toBe("/api/drive/upload/s2?index=0");
  });

  it("sends again the pieces the server says are missing on complete (409)", async () => {
    const net = fakeNet({ complete: (n) => (n === 1 ? { status: 409, body: { missing: [1] } } : { status: 200, body: { path: "Dest/a" } }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 25)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "completato", path: "Dest/a" });
    expect(net.puts().filter((u) => u.endsWith("index=1"))).toHaveLength(2);
    expect(net.puts().filter((u) => u.endsWith("index=0"))).toHaveLength(1);
    expect(net.stats().completes).toBe(2);
  });

  it("gives up after two rounds of missing pieces", async () => {
    const net = fakeNet({ complete: () => ({ status: 409, body: { missing: [0], error: "Mancano dei pezzi" } }) });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 5)], target);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "errore", error: "Mancano dei pezzi" });
    expect(net.stats().completes).toBe(3);
  });

  it("cancels a running upload: aborts it and deletes the server session", async () => {
    const net = fakeNet({ holdChunks: true });
    const m = new UploadManager(net.deps);
    const [id] = m.add([file("a", 30)], target);
    await settle();
    m.cancel(id);
    await settle();
    expect(item(m, id)).toMatchObject({ status: "annullato", error: null });
    expect(net.calls).toContainEqual({ method: "DELETE", url: "/api/drive/upload/s1", body: undefined });
    expect(m.hasActive()).toBe(false);
    // not turned into an error by the aborted pieces, and never completed
    expect(net.stats().completes).toBe(0);
  });

  it("cancels a queued file without touching the network, and frees the slot", async () => {
    const net = fakeNet({ holdChunks: true });
    const m = new UploadManager(net.deps, { maxFiles: 1, maxChunks: 1 });
    const [a, b] = m.add([file("a", 5), file("b", 5)], target);
    await settle();
    m.cancel(b);
    expect(item(m, b).status).toBe("annullato");
    expect(net.calls.some((c) => c.method === "DELETE")).toBe(false);
    net.gates[0].release();
    await settle();
    expect(item(m, a).status).toBe("completato");
    expect(net.stats().creates).toBe(1);
  });

  it("cancelAll stops everything, and a cancelled file can be retried from scratch", async () => {
    const net = fakeNet({ holdChunks: true });
    const m = new UploadManager(net.deps);
    const ids = m.add([file("a", 5), file("b", 5), file("c", 5)], target);
    await settle();
    m.cancelAll();
    await settle();
    expect(m.getSnapshot().every((i) => i.status === "annullato")).toBe(true);
    m.retry(ids[0]);
    await settle();
    net.gates.at(-1)!.release();
    await settle();
    expect(item(m, ids[0]).status).toBe("completato");
    expect(net.stats().creates).toBe(3); // 2 first sessions + a new one
  });

  it("removes and clears finished files but never an active one", async () => {
    const net = fakeNet({ holdChunks: true, chunk: undefined });
    const m = new UploadManager(net.deps, { maxFiles: 1, maxChunks: 1 });
    const [a, b] = m.add([file("a", 5), file("b", 5)], target);
    await settle();
    m.remove(a); // running: ignored
    expect(m.getSnapshot()).toHaveLength(2);
    net.gates[0].release();
    await settle();
    m.clearFinished();
    expect(m.getSnapshot().map((i) => i.id)).toEqual([b]);
    m.remove(b); // now running: ignored
    expect(m.getSnapshot()).toHaveLength(1);
    m.cancel(b);
    m.remove(b);
    expect(m.getSnapshot()).toEqual([]);
  });

  it("keeps the failed files when clearing, they need a decision", async () => {
    const net = fakeNet({ chunk: () => ({ status: 413, body: null }) });
    const m = new UploadManager(net.deps);
    m.add([file("a", 5)], target);
    await settle();
    m.clearFinished();
    expect(m.getSnapshot()).toHaveLength(1);
    expect(m.getSnapshot()[0].status).toBe("errore");
  });

  it("follows the useSyncExternalStore contract: stable snapshot, notified on change", async () => {
    const net = fakeNet();
    const m = new UploadManager(net.deps);
    let notified = 0;
    const off = m.subscribe(() => notified++);
    const empty = m.getSnapshot();
    expect(m.getSnapshot()).toBe(empty);
    m.add([file("a", 5)], target);
    expect(m.getSnapshot()).not.toBe(empty);
    const now = m.getSnapshot();
    expect(m.getSnapshot()).toBe(now);
    await settle();
    expect(notified).toBeGreaterThan(2);
    off();
    const seen = notified;
    m.clearFinished();
    expect(notified).toBe(seen);
  });

  it("throttles progress notifications within a piece", async () => {
    const deps = fakeNet({ holdChunks: true, create: () => ({ status: 200, body: { uploadId: "p", chunkSize: 1000 } }) });
    let onProgress: ((n: number) => void) | null = null;
    const net: UploadDeps = {
      ...deps.deps,
      sendChunk(url, blob, o) {
        onProgress = o.onProgress;
        return deps.deps.sendChunk(url, blob, o);
      },
    };
    const m = new UploadManager(net);
    let notified = 0;
    m.subscribe(() => notified++);
    const [id] = m.add([file("a", 1000)], target);
    await settle();
    const base = notified;
    const report = onProgress as unknown as (n: number) => void;
    for (let i = 1; i <= 50; i++) report(i * 10); // 50 events at the same instant
    expect(notified - base).toBeLessThanOrEqual(1);
    deps.advance(1000);
    report(900);
    expect(item(m, id).sentBytes).toBe(900);
    deps.gates[0].release();
    await settle();
    expect(item(m, id)).toMatchObject({ status: "completato", sentBytes: 1000 });
  });

  it("honours the piece size the server asks for", async () => {
    const net = fakeNet({ create: () => ({ status: 200, body: { uploadId: "z", chunkSize: 5 } }) });
    const m = new UploadManager(net.deps);
    m.add([file("a", 12)], target);
    await settle();
    expect(net.puts()).toHaveLength(3);
  });
});
