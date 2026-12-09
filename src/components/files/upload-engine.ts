// Chunked upload engine of the file module (protocol: DESIGN-FILE §4):
//   POST   /api/drive/upload                    {storage, dir, name, size} → {uploadId, chunkSize}
//   PUT    /api/drive/upload/<id>?index=<n>     (binary body)              → {received}
//   POST   /api/drive/upload/<id>/complete                                 → {path}
//   DELETE /api/drive/upload/<id>               (cancel)
// Plain TypeScript, no React and no globals: the network, the clock and the timers are injected
// (UploadDeps), so queueing, retries and progress are unit-tested without a browser.
import type { StorageId } from "@/db/schema";
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
import filesUpload from "@/i18n/messages/files-upload";

/** Pieces of 8 MB: under the limits of nginx and of the Next proxy. The server may answer another size. */
export const CHUNK_SIZE = 8 * 1024 * 1024;
/** At most 3 pieces of one file travel together. */
export const MAX_PARALLEL_CHUNKS = 3;
/** At most 2 files are uploaded at the same time; the others wait in the queue. */
export const MAX_PARALLEL_FILES = 2;
/** A failed piece is retried up to 3 times (4 attempts in all) with a growing wait. */
export const MAX_RETRIES = 3;
/** Progress notifications are throttled: a piece reports progress many times per second. */
const EMIT_EVERY_MS = 150;

/** Number of pieces of a file (0 for an empty file: it goes straight to "complete"). */
export function chunkCount(size: number, chunkSize: number = CHUNK_SIZE): number {
  if (!(size > 0) || !(chunkSize > 0)) return 0;
  return Math.ceil(size / chunkSize);
}

/** Byte range [start, end) of piece `index` (the last one is shorter). */
export function chunkBounds(index: number, size: number, chunkSize: number = CHUNK_SIZE): { start: number; end: number } {
  const start = Math.min(index * chunkSize, size);
  return { start, end: Math.min(start + chunkSize, size) };
}

/** Wait before retry number `retry` (1-based): 1 s, 2 s, 4 s… capped at 8 s. */
export function retryDelayMs(retry: number): number {
  return Math.min(1000 * 2 ** Math.max(retry - 1, 0), 8000);
}

/** Network errors (status 0), timeouts, throttling and server errors are worth another attempt; the rest is final. */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
}

/** Seconds left at the current speed (null when it cannot be told). */
export function etaSeconds(remainingBytes: number, bytesPerSecond: number): number | null {
  if (!(bytesPerSecond > 0) || !(remainingBytes >= 0)) return null;
  return remainingBytes / bytesPerSecond;
}

/** Average speed over a sliding window of the last `windowMs` (smooths the bursts of the pieces). */
export class SpeedMeter {
  private samples: { at: number; bytes: number }[] = [];
  constructor(private readonly windowMs = 5000) {}

  /** Records the total bytes sent so far, at time `at` (ms). */
  sample(at: number, totalBytes: number): void {
    const last = this.samples[this.samples.length - 1];
    // a retried piece makes the total go back: restart from here instead of reporting a negative speed
    if (last && totalBytes < last.bytes) this.samples = [];
    this.samples.push({ at, bytes: totalBytes });
    while (this.samples.length > 2 && at - this.samples[1].at >= this.windowMs) this.samples.shift();
  }

  bytesPerSecond(): number {
    if (this.samples.length < 2) return 0;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = (last.at - first.at) / 1000;
    return dt > 0 ? Math.max(last.bytes - first.bytes, 0) / dt : 0;
  }
}

export type UploadStatus = "in_coda" | "in_corso" | "completato" | "errore" | "annullato";

/** What the UI shows of one file (immutable: a new object at every change, for useSyncExternalStore). */
export type UploadItem = {
  id: string;
  name: string;
  size: number;
  storage: StorageId;
  dir: string;
  status: UploadStatus;
  sentBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  /** A piece failed and is waiting for its next attempt (1-based). */
  retrying: number;
  error: string | null;
  /** Final path in the storage (the server may have renamed the file), once completed. */
  path: string | null;
};

export const isActiveUpload = (i: Pick<UploadItem, "status">) => i.status === "in_coda" || i.status === "in_corso";

/** Overall progress of a set of uploads, 0..1 (completed files count fully; empty set = 0). */
export function overallProgress(items: Pick<UploadItem, "size" | "sentBytes" | "status">[]): number {
  const live = items.filter((i) => i.status !== "annullato");
  const total = live.reduce((n, i) => n + i.size, 0);
  if (total === 0) return live.length > 0 && live.every((i) => i.status === "completato") ? 1 : 0;
  const sent = live.reduce((n, i) => n + (i.status === "completato" ? i.size : Math.min(i.sentBytes, i.size)), 0);
  return Math.min(sent / total, 1);
}

export type HttpResult = { status: number; body: unknown };

export type RequestOptions = { json?: unknown; signal?: AbortSignal };
export type ChunkOptions = { signal: AbortSignal; onProgress: (loaded: number) => void };

export type UploadDeps = {
  /** Language of the messages kept on failed items (default Italian). */
  locale?: Locale;
  /** Small JSON request. Never rejects for HTTP/network errors (status 0); rejects only when aborted. */
  request(method: "POST" | "DELETE", url: string, opts?: RequestOptions): Promise<HttpResult>;
  /** One binary piece (PUT) with upload progress. Same contract as `request`. */
  sendChunk(url: string, body: Blob, opts: ChunkOptions): Promise<HttpResult>;
  /** Waits `ms`; rejects with an AbortError when `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
};

export type UploadOptions = {
  chunkSize?: number;
  maxFiles?: number;
  maxChunks?: number;
  maxRetries?: number;
};

export type UploadTarget = { storage: StorageId; dir: string };

class UploadFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const isAbort = (e: unknown) => e instanceof Error && e.name === "AbortError";

/** Message for a failed request (the route's own `{error}` text wins: it is already for the user). */
export function failureMessage(res: HttpResult, locale: Locale = "it"): string {
  const body = res.body as { error?: unknown } | null;
  if (body && typeof body.error === "string" && body.error) return body.error;
  const t = tFor(filesUpload, locale);
  switch (res.status) {
    case 0:
      return t("failure.connection");
    case 401:
      return t("failure.session");
    case 403:
      return t("failure.forbidden");
    case 404:
      return t("failure.expired");
    case 413:
      return t("failure.tooLarge");
    case 507:
      return t("failure.noSpace");
    default:
      return t("failure.http", { status: res.status });
  }
}

type Entry = {
  item: UploadItem;
  file: Blob;
  running: boolean;
  cancelled: boolean;
  abort: AbortController | null;
  uploadId: string | null;
  chunkSize: number;
  done: Set<number>;
  inflight: Map<number, number>;
  meter: SpeedMeter;
  lastEmit: number;
  /** The server forgot the session (404): "Riprova" must start a new one. */
  sessionLost: boolean;
};

/**
 * Queue of uploads. `getSnapshot`/`subscribe` follow the useSyncExternalStore contract; the
 * snapshot array only changes when something did.
 */
export class UploadManager {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private snapshot: UploadItem[] = [];
  private seq = 0;
  private readonly chunkSize: number;
  private readonly maxFiles: number;
  private readonly maxChunks: number;
  private readonly maxRetries: number;

  constructor(
    private readonly deps: UploadDeps,
    opts: UploadOptions = {},
  ) {
    this.chunkSize = opts.chunkSize ?? CHUNK_SIZE;
    this.maxFiles = opts.maxFiles ?? MAX_PARALLEL_FILES;
    this.maxChunks = opts.maxChunks ?? MAX_PARALLEL_CHUNKS;
    this.maxRetries = opts.maxRetries ?? MAX_RETRIES;
  }

  private get locale(): Locale {
    return this.deps.locale ?? "it";
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): UploadItem[] => this.snapshot;

  /** True while a file waits or travels: the page must not be left. */
  hasActive(): boolean {
    return this.snapshot.some(isActiveUpload);
  }

  /** Queues files for `target`; returns their ids. */
  add(files: File[], target: UploadTarget): string[] {
    const ids: string[] = [];
    for (const file of files) {
      const id = `up${++this.seq}`;
      ids.push(id);
      this.entries.set(id, {
        item: {
          id,
          name: file.name,
          size: file.size,
          storage: target.storage,
          dir: target.dir,
          status: "in_coda",
          sentBytes: 0,
          speedBps: 0,
          etaSeconds: null,
          retrying: 0,
          error: null,
          path: null,
        },
        file,
        running: false,
        cancelled: false,
        abort: null,
        uploadId: null,
        chunkSize: this.chunkSize,
        done: new Set(),
        inflight: new Map(),
        meter: new SpeedMeter(),
        lastEmit: 0,
        sessionLost: false,
      });
    }
    this.emit();
    this.pump();
    return ids;
  }

  /** Stops a file: a queued one is dropped, a running one is aborted and its server session deleted. */
  cancel(id: string): void {
    const e = this.entries.get(id);
    if (!e || !isActiveUpload(e.item)) return;
    e.cancelled = true;
    e.abort?.abort();
    this.discardSession(e);
    this.patch(e, { status: "annullato", speedBps: 0, etaSeconds: null, retrying: 0 });
    this.pump();
  }

  /** Stops everything still going (the page is closing). */
  cancelAll(): void {
    for (const id of this.entries.keys()) this.cancel(id);
  }

  /** Puts a failed or cancelled file back in the queue (a failed one resumes from the pieces already sent). */
  retry(id: string): void {
    const e = this.entries.get(id);
    if (!e || (e.item.status !== "errore" && e.item.status !== "annullato")) return;
    if (e.item.status === "annullato" || e.sessionLost) {
      e.uploadId = null;
      e.done.clear();
      e.sessionLost = false;
    }
    e.cancelled = false;
    e.inflight.clear();
    e.meter = new SpeedMeter();
    this.patch(e, { status: "in_coda", error: null, sentBytes: this.sent(e), speedBps: 0, etaSeconds: null, retrying: 0 });
    this.pump();
  }

  /** Removes a finished (or failed, or cancelled) file from the list. */
  remove(id: string): void {
    const e = this.entries.get(id);
    if (!e || isActiveUpload(e.item)) return;
    this.entries.delete(id);
    this.emit();
  }

  /** Removes every completed or cancelled file from the list (failed ones stay: they need a decision). */
  clearFinished(): void {
    for (const [id, e] of this.entries) {
      if (e.item.status === "completato" || e.item.status === "annullato") this.entries.delete(id);
    }
    this.emit();
  }

  private pump(): void {
    let running = 0;
    for (const e of this.entries.values()) if (e.running) running++;
    for (const e of this.entries.values()) {
      if (running >= this.maxFiles) break;
      if (e.item.status === "in_coda" && !e.running) {
        e.running = true;
        running++;
        void this.run(e);
      }
    }
  }

  private async run(e: Entry): Promise<void> {
    const ctl = new AbortController();
    e.abort = ctl;
    try {
      this.patch(e, { status: "in_corso", error: null, retrying: 0 });
      if (!e.uploadId) await this.openSession(e, ctl.signal);
      // "complete" can answer 409 + the pieces the server lacks (a piece it never stored): send those again, twice at most
      for (let round = 0; ; round++) {
        await this.sendPieces(e, ctl.signal);
        const res = await this.deps.request("POST", `/api/drive/upload/${encodeURIComponent(e.uploadId ?? "")}/complete`, { signal: ctl.signal });
        const body = res.body as { path?: unknown; missing?: unknown } | null;
        if (res.status >= 200 && res.status < 300 && typeof body?.path === "string") {
          e.uploadId = null; // consumed by the server
          e.inflight.clear();
          this.patch(e, { status: "completato", sentBytes: e.item.size, speedBps: 0, etaSeconds: null, retrying: 0, path: body.path });
          break;
        }
        if (res.status === 409 && Array.isArray(body?.missing) && body.missing.length > 0 && round < 2) {
          for (const i of body.missing) if (typeof i === "number") e.done.delete(i);
          continue;
        }
        throw new UploadFailure(failureMessage(res, this.locale), res.status);
      }
    } catch (err) {
      if (!e.cancelled) {
        if (err instanceof UploadFailure && err.status === 404) e.sessionLost = true;
        const t = tFor(filesUpload, this.locale);
        const message = err instanceof UploadFailure ? err.message : isAbort(err) ? t("failure.aborted") : t("failure.generic");
        this.patch(e, { status: "errore", error: message, speedBps: 0, etaSeconds: null, retrying: 0 });
      }
    } finally {
      e.abort = null;
      e.running = false;
      this.pump();
    }
  }

  private async openSession(e: Entry, signal: AbortSignal): Promise<void> {
    const body = { storage: e.item.storage, dir: e.item.dir, name: e.item.name, size: e.item.size };
    for (let attempt = 0; ; attempt++) {
      const res = await this.deps.request("POST", "/api/drive/upload", { json: body, signal });
      const data = res.body as { uploadId?: unknown; chunkSize?: unknown } | null;
      if (res.status >= 200 && res.status < 300 && typeof data?.uploadId === "string") {
        e.uploadId = data.uploadId;
        e.chunkSize = typeof data.chunkSize === "number" && data.chunkSize > 0 ? data.chunkSize : this.chunkSize;
        return;
      }
      if (!isRetryableStatus(res.status) || attempt >= this.maxRetries) throw new UploadFailure(failureMessage(res, this.locale), res.status);
      this.patch(e, { retrying: attempt + 1 });
      await this.deps.sleep(retryDelayMs(attempt + 1), signal);
    }
  }

  /** Sends every piece not yet acknowledged, `maxChunks` at a time; the first final failure stops the others. */
  private async sendPieces(e: Entry, parent: AbortSignal): Promise<void> {
    const total = chunkCount(e.item.size, e.chunkSize);
    const pending: number[] = [];
    for (let i = 0; i < total; i++) if (!e.done.has(i)) pending.push(i);
    const stop = new AbortController();
    const onParentAbort = () => stop.abort();
    parent.addEventListener("abort", onParentAbort);
    let failure: unknown = null;
    const worker = async () => {
      for (let index = pending.shift(); index !== undefined; index = pending.shift()) {
        try {
          await this.sendPiece(e, index, stop.signal);
        } catch (err) {
          // keep the first real cause: the siblings aborted by `stop` only report an AbortError
          if (failure === null || (isAbort(failure) && !isAbort(err))) failure = err;
          stop.abort();
          return;
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(this.maxChunks, pending.length) }, worker));
    } finally {
      parent.removeEventListener("abort", onParentAbort);
    }
    if (failure !== null) throw failure;
    if (parent.aborted) throw new DOMException("aborted", "AbortError");
  }

  private async sendPiece(e: Entry, index: number, signal: AbortSignal): Promise<void> {
    const { start, end } = chunkBounds(index, e.item.size, e.chunkSize);
    const blob = e.file.slice(start, end);
    const url = `/api/drive/upload/${encodeURIComponent(e.uploadId ?? "")}?index=${index}`;
    for (let attempt = 0; ; attempt++) {
      e.inflight.set(index, 0);
      const res = await this.deps.sendChunk(url, blob, {
        signal,
        onProgress: (loaded) => {
          e.inflight.set(index, Math.min(loaded, end - start));
          this.progress(e);
        },
      });
      e.inflight.delete(index);
      if (res.status >= 200 && res.status < 300) {
        e.done.add(index);
        this.progress(e, true);
        return;
      }
      this.progress(e, true);
      // the server words most piece failures as "riprova" (400): worth the same retries as a network error
      if (!(isRetryableStatus(res.status) || res.status === 400) || attempt >= this.maxRetries) throw new UploadFailure(failureMessage(res, this.locale), res.status);
      this.patch(e, { retrying: attempt + 1 });
      await this.deps.sleep(retryDelayMs(attempt + 1), signal);
      this.patch(e, { retrying: 0 });
    }
  }

  /** Bytes acknowledged by the server plus the partial progress of the pieces in flight. */
  private sent(e: Entry): number {
    let n = 0;
    for (const i of e.done) {
      const b = chunkBounds(i, e.item.size, e.chunkSize);
      n += b.end - b.start;
    }
    for (const v of e.inflight.values()) n += v;
    return Math.min(n, e.item.size);
  }

  private progress(e: Entry, force = false): void {
    if (e.item.status !== "in_corso") return;
    const now = this.deps.now();
    const sentBytes = this.sent(e);
    e.meter.sample(now, sentBytes);
    if (!force && now - e.lastEmit < EMIT_EVERY_MS) return;
    e.lastEmit = now;
    const speedBps = e.meter.bytesPerSecond();
    this.patch(e, { sentBytes, speedBps, etaSeconds: etaSeconds(e.item.size - sentBytes, speedBps) });
  }

  private discardSession(e: Entry): void {
    const id = e.uploadId;
    e.uploadId = null;
    e.done.clear();
    e.inflight.clear();
    if (id) void this.deps.request("DELETE", `/api/drive/upload/${encodeURIComponent(id)}`).catch(() => undefined);
  }

  private patch(e: Entry, change: Partial<UploadItem>): void {
    e.item = { ...e.item, ...change };
    this.emit();
  }

  private emit(): void {
    this.snapshot = [...this.entries.values()].map((e) => e.item);
    for (const l of this.listeners) l();
  }
}

/** Real network and timers (browser only). */
export function browserUploadDeps(locale: Locale = "it"): UploadDeps {
  const parse = (text: string): unknown => {
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  };
  return {
    locale,
    now: () => Date.now(),
    sleep: (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
        const t = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          reject(new DOMException("aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      }),
    async request(method, url, opts = {}) {
      try {
        const res = await fetch(url, {
          method,
          credentials: "same-origin",
          signal: opts.signal,
          headers: opts.json !== undefined ? { "Content-Type": "application/json" } : undefined,
          body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
        });
        return { status: res.status, body: parse(await res.text()) };
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        return { status: 0, body: null };
      }
    },
    sendChunk(url, body, { signal, onProgress }) {
      return new Promise<HttpResult>((resolve, reject) => {
        if (signal.aborted) return reject(new DOMException("aborted", "AbortError"));
        // XMLHttpRequest, not fetch: only it reports how much of the body has left the browser
        const xhr = new XMLHttpRequest();
        const onAbort = () => {
          xhr.abort();
          reject(new DOMException("aborted", "AbortError"));
        };
        const done = (result: HttpResult) => {
          signal.removeEventListener("abort", onAbort);
          resolve(result);
        };
        xhr.open("PUT", url);
        xhr.timeout = 10 * 60_000;
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.upload.onprogress = (ev) => onProgress(ev.loaded);
        xhr.onload = () => done({ status: xhr.status, body: parse(xhr.responseText) });
        xhr.onerror = () => done({ status: 0, body: null });
        xhr.ontimeout = () => done({ status: 0, body: null });
        signal.addEventListener("abort", onAbort, { once: true });
        xhr.send(body);
      });
    },
  };
}
