import { createHash, randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import { getDb, type Db } from "@/db/client";
import type { ApiQuotaBucket } from "@/db/schema";
import { getDeps, type Deps } from "@/server/deps";
import { recordAggregate, writeAudit } from "./audit";
import { authenticate, isApiEnabled, type ApiPrincipal } from "./auth";
import {
  ApiError,
  apiDisabled,
  badRequest,
  idempotencyInProgress,
  idempotencyKeyRequired,
  idempotencyKeyReused,
  idempotencyOutcomeUnknown,
  insufficientScope,
  internalError,
  methodNotAllowed,
  notFound,
  preconditionFailed,
  preconditionRequired,
  quotaExceeded,
  rateLimited,
  toApiError,
  toErrorResponse,
  validation,
} from "./errors";
import { canonicalJson, checkIfMatch, etagOf } from "./etag";
import { claim, complete, release } from "./idempotency";
import { consumeQuota } from "./quota";
import { consumeRate, rateLimitHeaders } from "./rate-limit";
import { registry } from "./registry";
import type { ApiOperation, BodyKind, OperationContext, OperationInput, RawPayload, StreamResult } from "./registry/types";
import { contentDisposition } from "@/server/files/http";
import { type BodyData, httpBodyReader, JSON_BODY_MAX, UPLOAD_BODY_MAX } from "./request-body";
import { revalidateSafe } from "./revalidate";
import { createRouter, type Router } from "./router";
import { missingScopes } from "./scopes";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;
const API_PREFIX = "/api/v1";

/** Input as it arrives, before validation. `readBody` is called only after the scope check, and only for operations that take a body. */
export type RawInput = {
  params: Record<string, string>;
  query: Record<string, string | string[]>;
  readBody?: (kind: BodyKind, maxBytes: number) => Promise<BodyData>;
};

export type PipelineOpts = {
  db: Db;
  deps: Deps;
  /** Fixed instant of the request (default: now). */
  now?: Date;
  requestId?: string;
  /** `Idempotency-Key` header (MCP: the `idempotencyKey` argument). */
  idempotencyKey?: string | null;
  /** `If-Match` header (MCP: the `ifMatch` argument). */
  ifMatch?: string | null;
  userAgent?: string | null;
  /** Method for the audit row of a request that matched no operation. */
  method?: string;
  /** Replaces the method in every audit row (MCP: `"MCP"`, the channel; `operationId` still says what ran). */
  auditMethod?: string;
  /** Replaces the Next `revalidatePath` (default: no-op outside a Next request). */
  revalidate?: (path: string) => void;
};

/** Outcome of the pipeline: the same for HTTP (`toResponse`) and MCP. */
export type OperationOutcome = {
  status: number;
  requestId: string;
  headers: Record<string, string>;
  /** JSON body: the DTO, or the error envelope. */
  json?: unknown;
  /** Binary download instead of `json`. */
  stream?: StreamResult;
  /** Set when the call failed. */
  error?: ApiError;
};

export const baseHeaders = (requestId: string): Record<string, string> => ({
  "Cache-Control": "no-store",
  "X-Request-Id": requestId,
  "X-Content-Type-Options": "nosniff",
});

/** Only these headers of a handler's answer are kept; everything else (cache, CORS, sniffing, request id) is the pipeline's. */
const HANDLER_HEADERS = new Set(["etag", "content-disposition"]);
const fromHandler = (h: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(h ?? {}).filter(([k]) => HANDLER_HEADERS.has(k.toLowerCase())));

export function errorOutcome(err: unknown, requestId: string, extra: Record<string, string> = {}): OperationOutcome {
  const apiError = toApiError(err);
  const r = toErrorResponse(apiError, requestId);
  return { status: r.status, requestId, headers: { ...baseHeaders(requestId), ...extra, ...r.headers }, json: r.body, error: apiError };
}

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Stable digest of whatever the client sent as body, for the idempotency fingerprint. */
async function bodyFingerprint(input: OperationInput, raw: RawPayload | null): Promise<unknown> {
  if (!raw) return input.body ?? null;
  if (raw.kind === "raw") return { raw: sha256(raw.bytes), contentType: raw.contentType };
  const parts: unknown[] = [];
  for (const [name, value] of raw.form.entries()) {
    parts.push(typeof value === "string" ? [name, value] : [name, value.name, value.type, sha256(Buffer.from(await value.arrayBuffer()))]);
  }
  return { multipart: parts };
}

function validate(op: ApiOperation, raw: RawInput, body: BodyData | null): OperationInput {
  const issues: z.core.$ZodIssue[] = [];
  const run = (schema: z.ZodType | undefined, value: unknown, prefix: string | null) => {
    if (!schema) return value;
    const r = schema.safeParse(value);
    if (r.success) return r.data;
    for (const i of r.error.issues) issues.push({ ...i, path: prefix ? [prefix, ...i.path] : i.path });
    return undefined;
  };
  const params = op.input.params ? run(op.input.params, raw.params, "params") : raw.params;
  const queryParsed = run(op.input.query ?? strictEmpty, raw.query, "query");
  const jsonBody = body && "json" in body ? body.json : undefined;
  const parsedBody = op.input.body ? run(op.input.body, jsonBody, null) : undefined;
  if (issues.length > 0) throw validation(new ZodError(issues));
  return { params, query: queryParsed, body: parsedBody, raw: body && "raw" in body ? body.raw : null } as OperationInput;
}

// An operation without a `query` schema accepts no query parameters (Zod strict).
const strictEmpty = z.strictObject({});

/**
 * Runs an operation for an authenticated principal: steps 4-12 of docs/api/DESIGN.md §5 (rate
 * limit, scopes, input, idempotency, quota, If-Match, handler, DTO, audit). Never throws: every
 * failure is an `OperationOutcome` with `error` set. HTTP wraps it in `handleHttp`; MCP calls it directly.
 *
 * Two orderings differ slightly from the spec text, on purpose: a missing or malformed
 * `Idempotency-Key` and a missing `If-Match` answer before the body is validated, and an
 * `{ scopes: fn }` operation checks its scopes after validation (the function needs the input).
 */
export function runOperation(op: ApiOperation, raw: RawInput, principal: ApiPrincipal, opts: PipelineOpts): Promise<OperationOutcome> {
  return execute(op, null, raw, principal, opts);
}

async function execute(
  op: ApiOperation | null,
  routeError: ApiError | null,
  raw: RawInput,
  principal: ApiPrincipal,
  opts: PipelineOpts,
): Promise<OperationOutcome> {
  const started = performance.now();
  const { db } = opts;
  const now = opts.now ?? new Date();
  const requestId = opts.requestId ?? randomUUID();
  const keyId = principal.apiKey.id;
  const idemKey = opts.idempotencyKey ?? null;

  let audited = true;
  let input: OperationInput | undefined;
  let output: unknown;
  let reservation: string | null = null;
  let handlerStarted = false;
  let extraHeaders: Record<string, string> = {};
  let outcome: OperationOutcome;

  try {
    // 4. rate limit per key, before the scopes
    const rate = consumeRate(keyId, op?.rateClass ?? "read", 1, now.getTime());
    extraHeaders = rateLimitHeaders(rate);
    if (!rate.ok) {
      audited = false;
      recordAggregate("rate_limited", `key:${keyId}`, now.getTime());
      throw rateLimited(rate.retryAfterS);
    }
    if (routeError || !op) throw routeError ?? notFound();

    // 5. scopes (the function form waits for the input)
    const forbid = (missing: ReturnType<typeof missingScopes>) => {
      recordAggregate("forbidden", `key:${keyId}`, now.getTime());
      return insufficientScope(missing);
    };
    if (typeof op.scopes !== "function") {
      const missing = missingScopes(principal.scopes, op.scopes);
      if (missing.length > 0) throw forbid(missing);
    }

    // 7a. Idempotency-Key present and well-formed (before reading the body)
    if (op.mutation) {
      if (!idemKey) throw idempotencyKeyRequired();
      if (!IDEMPOTENCY_KEY_RE.test(idemKey)) throw badRequest("invalid_idempotency_key", "Idempotency-Key must be 8 to 128 characters of A-Z a-z 0-9 _ -");
    }
    // 9a. If-Match present (an operation with function scopes answers 403 before 428: see below)
    if (op.ifMatch && typeof op.scopes !== "function" && !opts.ifMatch?.trim()) throw preconditionRequired();

    // 6. body and validation
    const kind: BodyKind = op.bodyKind ?? "json";
    const takesBody = kind !== "json" || op.input.body !== undefined;
    let body: BodyData | null = null;
    if (takesBody) {
      if (!raw.readBody) throw badRequest("body_unavailable", "This operation needs a request body");
      body = await raw.readBody(kind, op.maxBodyBytes ?? (kind === "json" ? JSON_BODY_MAX : UPLOAD_BODY_MAX));
    }
    input = validate(op, raw, body);
    if (typeof op.scopes === "function") {
      const missing = missingScopes(principal.scopes, op.scopes(input));
      if (missing.length > 0) throw forbid(missing);
      if (op.ifMatch && !opts.ifMatch?.trim()) throw preconditionRequired();
    }
    // batch: the rest of the cost, all or nothing
    const units = op.cost ? Math.max(1, Math.floor(op.cost(input))) : 1;
    if (units > 1) {
      const extra = consumeRate(keyId, op.rateClass, units - 1, now.getTime());
      extraHeaders = rateLimitHeaders(extra);
      if (!extra.ok) {
        recordAggregate("rate_limited", `key:${keyId}`, now.getTime());
        throw rateLimited(extra.retryAfterS);
      }
    }

    // 7b. idempotency reservation
    if (op.mutation && idemKey) {
      const requestHash = sha256(
        canonicalJson({ m: op.method, r: op.path, p: input.params, q: input.query, b: await bodyFingerprint(input, input.raw) }),
      );
      const c = claim(db, { apiKeyId: keyId, key: idemKey, method: op.method, route: op.path, requestHash, now });
      if (c.kind === "replay") {
        const replayed = c.status >= 400 && c.body && typeof c.body === "object" ? { ...(c.body as object), requestId } : c.body;
        output = c.status < 400 ? c.body : undefined;
        outcome = {
          status: c.status,
          requestId,
          headers: { ...baseHeaders(requestId), ...extraHeaders, "Idempotent-Replayed": "true" },
          json: replayed,
          error: c.status >= 400 ? new ApiError(c.status, (c.body as { error?: { code?: string } })?.error?.code ?? "error", "Replayed error") : undefined,
        };
        return await finish(outcome);
      }
      if (c.kind === "in_progress") throw idempotencyInProgress();
      if (c.kind === "mismatch") throw idempotencyKeyReused();
      if (c.kind === "unknown") throw idempotencyOutcomeUnknown();
      reservation = idemKey;
    }

    const ctx = makeContext(principal, opts, now, requestId);

    // 8. declarative quota
    if (op.quota) {
      const n = typeof op.quota.units === "function" ? op.quota.units(input) : (op.quota.units ?? 1);
      ctx.consumeQuota(op.quota.bucket, n);
    }

    // 10. handler
    handlerStarted = true;
    const res = await op.handler(ctx, input);
    if (op.ifMatch && !(ctx as CheckedContext).__ifMatchChecked) {
      console.error(`[api] operation ${op.id} declares ifMatch but its handler never called ctx.assertIfMatch`);
      throw internalError();
    }

    // 11. answer
    if ("stream" in res) {
      outcome = { status: res.status ?? 200, requestId, headers: { ...fromHandler(res.headers), ...baseHeaders(requestId), ...extraHeaders }, stream: res };
      // a binary answer to a write is not stored: the reservation stays pending, then `unknown`
    } else {
      const parsed = op.output.safeParse(res.body);
      if (!parsed.success) {
        console.error(`[api] ${op.id}: output does not match its schema`, parsed.error.issues.map((i: z.core.$ZodIssue) => `${i.path.join(".")}: ${i.message}`));
        throw internalError();
      }
      output = parsed.data;
      const status = res.status ?? 200;
      const headers: Record<string, string> = { ...fromHandler(res.headers), ...baseHeaders(requestId), ...extraHeaders, "Content-Type": "application/json; charset=utf-8" };
      // an operation whose answer carries more than the resource (scope-filtered sub-objects) sets the ETag itself
      if (op.etag && !Object.keys(res.headers ?? {}).some((h) => h.toLowerCase() === "etag")) headers.ETag = etagOf(output);
      outcome = { status, requestId, headers, json: output };
      if (reservation) {
        complete(db, { apiKeyId: keyId, key: reservation, status, body: output });
        reservation = null;
      }
    }
    return await finish(outcome);
  } catch (err) {
    // a ZodError that reaches here came from a service re-validating with its own schema (our own
    // input validation throws an ApiError): the client sees a 422, but it may hide a server bug
    if (err instanceof ZodError) {
      console.error(`[api] ${requestId} ${op?.id ?? "?"}: internal ZodError mapped to 422`, err.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    }
    const apiError = toApiError(err);
    if (reservation) {
      // nothing was executed (precondition or quota refused, possibly inside the handler): free the key for the retry
      if (!handlerStarted || [412, 428, 429].includes(apiError.status)) release(db, { apiKeyId: keyId, key: reservation });
      else if (apiError.status < 500) {
        complete(db, { apiKeyId: keyId, key: reservation, status: apiError.status, body: { error: (toErrorResponse(apiError, requestId).body as { error: unknown }).error } });
      } // else: the outcome is unknown, the reservation expires as `unknown`
    }
    return await finish(errorOutcome(apiError, requestId, extraHeaders));
  }

  async function finish(o: OperationOutcome): Promise<OperationOutcome> {
    if (audited) {
      try {
        writeAudit(db, {
          apiKeyId: keyId,
          userId: principal.user.id,
          requestId,
          method: opts.auditMethod ?? op?.method ?? opts.method ?? "GET",
          operationId: op?.id ?? null,
          resourceType: op?.audit.resourceType ?? null,
          resourceId: op && input ? safeResourceId(op, input, o.error ? undefined : output) : null,
          status: o.status,
          errorCode: o.error?.code ?? null,
          ip: principal.ip,
          userAgent: opts.userAgent ?? null,
          durationMs: performance.now() - started,
          at: now,
        });
      } catch (e) {
        console.error("[api] audit write failed:", e instanceof Error ? e.message : e);
      }
    }
    return o;
  }
}

function safeResourceId(op: ApiOperation, input: OperationInput, output: unknown): string | null {
  try {
    return op.audit.resourceId(input, output) ?? null;
  } catch {
    return null;
  }
}

type CheckedContext = OperationContext & { __ifMatchChecked?: boolean };

function makeContext(principal: ApiPrincipal, opts: PipelineOpts, now: Date, requestId: string): OperationContext {
  const ctx: CheckedContext = {
    db: opts.db,
    principal,
    requestId,
    now,
    deps: opts.deps,
    revalidate: opts.revalidate ?? revalidateSafe,
    ifMatch: opts.ifMatch ?? null,
    assertIfMatch(currentDto) {
      ctx.__ifMatchChecked = true;
      const r = checkIfMatch(opts.ifMatch, currentDto);
      if (r === "missing") throw preconditionRequired();
      if (r === "mismatch") throw preconditionFailed();
    },
    consumeQuota(bucket: ApiQuotaBucket, n: number) {
      if (!consumeQuota(opts.db, principal.apiKey.id, bucket, n, principal.quotas[bucket], now)) throw quotaExceeded(bucket);
    },
  };
  return ctx;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────────────────────

export function toResponse(o: OperationOutcome): Response {
  if (o.stream) {
    const s = o.stream;
    const headers = new Headers(o.headers);
    headers.set("Content-Type", s.contentType);
    if (s.contentLength !== undefined) headers.set("Content-Length", String(s.contentLength));
    if (s.filename) {
      // RFC 6266 / 8187: ASCII fallback plus filename*; control chars and quotes never reach the header
      headers.set("Content-Disposition", contentDisposition(s.filename));
    }
    return new Response(s.stream, { status: o.status, headers });
  }
  const headers = new Headers(o.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(o.status === 204 ? null : JSON.stringify(o.json ?? null), { status: o.status, headers });
}

export type HandleOpts = {
  db?: Db;
  deps?: Deps;
  now?: Date;
  /** Operations to serve (default: the registry). Tests pass their own. */
  registry?: readonly ApiOperation[];
  revalidate?: (path: string) => void;
};

const routers = new WeakMap<readonly ApiOperation[], Router>();
function routerFor(ops: readonly ApiOperation[]): Router {
  let r = routers.get(ops);
  if (!r) {
    r = createRouter(ops);
    routers.set(ops, r);
  }
  return r;
}

/** Path segments under /api/v1, without a trailing slash. */
function segmentsOf(pathname: string): string[] {
  const p = pathname.startsWith(API_PREFIX) ? pathname.slice(API_PREFIX.length) : pathname;
  const parts = p.split("/").slice(1);
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

const UNSAFE_QUERY_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** The query as a plain object; repeated keys become arrays. Keys that could touch the prototype are ignored. */
export function queryOf(url: URL): Record<string, string | string[]> {
  const q: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    if (UNSAFE_QUERY_KEYS.has(key)) continue;
    const all = url.searchParams.getAll(key);
    q[key] = all.length === 1 ? all[0] : all;
  }
  return q;
}

/** Steps 1-12 of docs/api/DESIGN.md §5: kill switch, authentication, routing, then `runOperation`. */
export async function handleHttp(req: Request, opts: HandleOpts = {}): Promise<Response> {
  const requestId = randomUUID();
  const method = req.method.toUpperCase();
  // no CORS: a preflight is refused, with the same hardening headers as any answer
  if (method === "OPTIONS") return toResponse(errorOutcome(methodNotAllowed(), requestId));

  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  let principal: ApiPrincipal;
  try {
    // 1. kill switch, 2-3. key and authentication (a failure never says why)
    if (!isApiEnabled(db)) throw apiDisabled();
    principal = authenticate(db, req, now);
  } catch (e) {
    return toResponse(errorOutcome(e, requestId));
  }

  const url = new URL(req.url);
  const match = routerFor(opts.registry ?? registry).match(method, segmentsOf(url.pathname));
  const pipelineOpts: PipelineOpts = {
    db,
    deps: opts.deps ?? getDeps(),
    now,
    requestId,
    idempotencyKey: req.headers.get("idempotency-key"),
    ifMatch: req.headers.get("if-match"),
    userAgent: req.headers.get("user-agent"),
    method,
    revalidate: opts.revalidate,
  };
  const raw: RawInput = { params: {}, query: queryOf(url), readBody: httpBodyReader(req) };

  if (match.kind === "match") {
    raw.params = match.params;
    return toResponse(await execute(match.op, null, raw, principal, pipelineOpts));
  }
  const routeError = match.kind === "method_not_allowed" ? methodNotAllowed() : notFound();
  const outcome = await execute(null, routeError, raw, principal, pipelineOpts);
  if (match.kind === "method_not_allowed") outcome.headers.Allow = match.allow.join(", ");
  return toResponse(outcome);
}
