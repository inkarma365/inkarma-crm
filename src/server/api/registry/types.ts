import type { z } from "zod";
import type { Db } from "@/db/client";
import type { ApiQuotaBucket } from "@/db/schema";
import type { Deps } from "@/server/deps";
import type { ApiPrincipal } from "../auth";
import type { RateClass } from "../rate-limit";
import type { ApiScope } from "../scopes";

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** Zod schemas (use `z.strictObject`) of the three places an operation reads its input from. */
export type InputSchemas = { params?: z.ZodType; query?: z.ZodType; body?: z.ZodType };

/** How the request body is read: `json` (default, validated by `input.body`), `raw` bytes or `multipart` form. */
export type BodyKind = "json" | "raw" | "multipart";

/** Body of a `raw` or `multipart` operation, after the size cap. */
export type RawPayload = { kind: "raw"; bytes: Buffer; contentType: string | null } | { kind: "multipart"; form: FormData };

type Parsed<S extends z.ZodType | undefined> = S extends z.ZodType ? z.output<S> : undefined;

/** What a handler receives: the validated input. `raw` is set only for `bodyKind` raw/multipart. */
export type OperationInput<S extends InputSchemas = InputSchemas> = {
  params: S["params"] extends z.ZodType ? z.output<S["params"]> : Record<string, string>;
  query: S["query"] extends z.ZodType ? z.output<S["query"]> : Record<string, never>;
  body: Parsed<S["body"]>;
  raw: RawPayload | null;
};

/**
 * Scopes an operation needs: a static all-of list, `{ anyOf }`, or a function of the validated input
 * returning an all-of list (field-dependent scopes such as customers:contact). The function form is
 * evaluated after validation (it needs the input); the other two before it.
 */
export type ScopeSpec<I> = readonly ApiScope[] | { anyOf: readonly ApiScope[] } | ((input: I) => readonly ApiScope[]);

/** Success result of a handler: JSON DTO (validated against `output`) with optional status and headers. */
export type JsonResult<O> = { status?: number; body: O; headers?: Record<string, string> };

/** Binary download. `contentLength` lets the response carry the size. `filename` becomes Content-Disposition. */
export type StreamResult = {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength?: number;
  filename?: string;
  status?: number;
  headers?: Record<string, string>;
};

export type HandlerResult<O> = JsonResult<O> | StreamResult;

export type OperationContext = {
  db: Db;
  /** Never serialise `principal.apiKey` (carries the secret hash). `principal.user.id` is the `byUserId` of every service call. */
  principal: ApiPrincipal;
  requestId: string;
  /** Fixed for the whole request. */
  now: Date;
  deps: Deps;
  /** `revalidatePath` of the pages touched by a write; a no-op outside a Next request (unit tests). */
  revalidate(path: string): void;
  /** Raw `If-Match` header (null if absent). Operations with `ifMatch: true` must call `assertIfMatch`. */
  ifMatch: string | null;
  /**
   * Compares `If-Match` with the ETag of the CURRENT DTO (the one a GET of the resource returns).
   * Throws 428 (no header) or 412 (mismatch). Call it in the same synchronous transaction as the write.
   */
  assertIfMatch(currentDto: unknown): void;
  /** Takes `n` units of a daily quota at run time (e.g. bytes known only after reading); throws 429 `quota_exceeded`. */
  consumeQuota(bucket: ApiQuotaBucket, n: number): void;
};

// The defaults are `any` so `ApiOperation[]` holds operations of every input and output type.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type ApiOperation<S extends InputSchemas = any, O extends z.ZodType = any> = {
  /** e.g. `customers.list`; the MCP tool name is this with `_` for `.`. */
  id: string;
  method: HttpMethod;
  /** Template under /api/v1, e.g. `/customers/{id}`. */
  path: string;
  scopes: ScopeSpec<OperationInput<S>>;
  rateClass: RateClass;
  input: S;
  /** Default `json`. For raw/multipart `input.body` stays unset and the handler reads `input.raw`. */
  bodyKind?: BodyKind;
  /** Body cap in bytes: default 1 MiB for json, 9 MiB for raw/multipart (must match the proxy cap). */
  maxBodyBytes?: number;
  output: O;
  /** `stream` for downloads: `output` is then unused (pass `z.unknown()`). Default `json`. */
  responseKind?: "json" | "stream";
  /** Status of the normal answer (documentation only; the handler may return its own). Default 200. */
  successStatus?: number;
  /** Writes: needs `Idempotency-Key`. */
  mutation: boolean;
  /** Needs `If-Match` (428 without it); the handler calls `ctx.assertIfMatch`. */
  ifMatch: boolean;
  /**
   * Adds an `ETag` header (of the output DTO) to the answer: detail GETs and modifications. A handler
   * that returns its own `ETag` header keeps it (used when the output holds more than the resource,
   * e.g. sub-objects filtered by scope: the ETag then covers the resource alone).
   */
  etag?: boolean;
  /** Daily quota taken before the handler runs. For amounts known later use `ctx.consumeQuota`. */
  quota?: { bucket: ApiQuotaBucket; units?: number | ((input: OperationInput<S>) => number) };
  /**
   * Rate-limit units of a batch (one per id). 1 is taken right after authentication; the rest
   * (`cost - 1`) right after validation, all or nothing (429 `rate_limited`).
   */
  cost?: (input: OperationInput<S>) => number;
  /** Audit row: server-derived resource. `output` is undefined when the call failed. */
  audit: { resourceType: string; resourceId: (input: OperationInput<S>, output: z.output<O> | undefined) => string | null };
  /**
   * RULE: a handler never writes (database, files, mail, anything) before `ctx.assertIfMatch` and
   * `ctx.consumeQuota` have run. The pipeline releases the idempotency reservation on 412, 428 and
   * 429 and assumes nothing was written, so a write before those checks could be repeated by the
   * client's retry. It may also set only `ETag` / `Content-Disposition` headers: the pipeline owns
   * the rest (Cache-Control, nosniff, CORS, request id).
   */
  handler: (ctx: OperationContext, input: OperationInput<S>) => Promise<HandlerResult<z.output<O>>>;
  /** English, for OpenAPI and MCP. */
  summary: string;
  description: string;
  /** A valid raw input, used by the registry-generated tests (needed when `scopes` is a function). */
  sample?: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Identity helper: infers the schemas so `handler` gets typed input and output. */
export function defineOperation<S extends InputSchemas, O extends z.ZodType>(op: ApiOperation<S, O>): ApiOperation<S, O> {
  return op;
}
