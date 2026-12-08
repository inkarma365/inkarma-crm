import { ZodError } from "zod";
import { UserError } from "@/server/errors";
import type { ApiScope } from "./scopes";

/**
 * Typed API error (docs/api/DESIGN.md §5): `code` is a stable snake_case taxonomy, never derived
 * from the Italian messages of the services. `message` is English.
 */
export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;
  missingScopes?: ApiScope[];
  retryAfterS?: number;
  constructor(
    status: number,
    code: string,
    message: string,
    extra: { fields?: Record<string, string>; missingScopes?: ApiScope[]; retryAfterS?: number } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

export const notFound = (message = "Resource not found") => new ApiError(404, "not_found", message);
/** Every authentication failure looks the same: no hint about which check failed. */
export const invalidApiKey = () => new ApiError(401, "invalid_api_key", "Missing or invalid API key");
export const insufficientScope = (missing: ApiScope[]) =>
  new ApiError(403, "insufficient_scope", `Missing scope: ${missing.join(", ")}`, { missingScopes: missing });

/** 422 with `fields`: dotted path of each invalid input → first message. */
export function validation(err: ZodError): ApiError {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.map(String).join(".") || "_";
    fields[key] ??= issue.message;
  }
  return new ApiError(422, "validation_failed", "Invalid input", { fields });
}

export const preconditionRequired = () => new ApiError(428, "precondition_required", "If-Match header is required");
export const preconditionFailed = () =>
  new ApiError(412, "precondition_failed", "The resource changed: fetch it again and retry with its new ETag");
export const conflict = (message = "The request conflicts with the current state") => new ApiError(409, "conflict", message);
export const rateLimited = (retryAfterS: number) =>
  new ApiError(429, "rate_limited", "Too many requests", { retryAfterS: Math.max(1, Math.ceil(retryAfterS)) });
export const quotaExceeded = (bucket?: string) =>
  new ApiError(429, "quota_exceeded", bucket ? `Daily quota exceeded: ${bucket}` : "Daily quota exceeded");
/** A network lookup (WHOIS, uptime check) failed: fixed text, never the underlying error or any address. */
export const upstreamError = () => new ApiError(502, "upstream_error", "The external lookup failed: try again later");
export const payloadTooLarge = () => new ApiError(413, "payload_too_large", "Request body too large");
export const unsupportedMediaType = () => new ApiError(415, "unsupported_media_type", "Content-Type must be application/json");
export const apiDisabled = () => new ApiError(503, "api_disabled", "The external API is disabled");
export const badRequest = (code: string, message: string) => new ApiError(400, code, message);
export const methodNotAllowed = () => new ApiError(405, "method_not_allowed", "Method not allowed");
export const unprocessable = (message: string) => new ApiError(422, "unprocessable", message);
export const idempotencyKeyRequired = () => new ApiError(428, "idempotency_key_required", "Idempotency-Key header is required");
export const idempotencyInProgress = () => new ApiError(409, "idempotency_in_progress", "A request with this Idempotency-Key is still running");
export const idempotencyKeyReused = () =>
  new ApiError(422, "idempotency_key_reused", "This Idempotency-Key was already used with a different request");
export const idempotencyOutcomeUnknown = () =>
  new ApiError(409, "idempotency_outcome_unknown", "The outcome of the first request with this Idempotency-Key is unknown: check the resource before retrying");
export const internalError = () => new ApiError(500, "internal_error", "Internal error");

export type ErrorResponse = { status: number; body: unknown; headers: Record<string, string> };

/**
 * Converts anything thrown into an `ApiError`: `ApiError` as is, unmapped `UserError` → 422
 * `unprocessable` with the service's message, anything else → 500 `internal_error` without details
 * (logged).
 */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof UserError) return unprocessable(err.message);
  // a service re-validating the input with its own (Italian) schema: the same 422 as our own validation
  if (err instanceof ZodError) return validation(err);
  console.error("[api] unexpected error", err);
  return internalError();
}

/**
 * Explicit per-operation mapping of a service error: `map` is keyed by the exact `UserError` message
 * (the services export them as constants, e.g. TASK_FORBIDDEN). Not in the map → `toApiError`.
 */
export function mapServiceError(err: unknown, map: Record<string, ApiError | (() => ApiError)>): ApiError {
  if (err instanceof UserError && Object.hasOwn(map, err.message)) {
    const m = map[err.message];
    return typeof m === "function" ? m() : m;
  }
  return toApiError(err);
}

export function toErrorResponse(err: unknown, requestId: string): ErrorResponse {
  const e = toApiError(err);
  const error: Record<string, unknown> = { code: e.code, message: e.message };
  if (e.fields) error.fields = e.fields;
  if (e.missingScopes) error.missingScopes = e.missingScopes;
  const headers: Record<string, string> = {};
  if (e.retryAfterS !== undefined) headers["Retry-After"] = String(e.retryAfterS);
  return { status: e.status, body: { error, requestId }, headers };
}
