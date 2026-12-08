import { ApiError, badRequest, payloadTooLarge, unsupportedMediaType } from "./errors";
import type { BodyKind, RawPayload } from "./registry/types";

export const JSON_BODY_MAX = 1024 * 1024;
/** Uploads: aligned with the proxy cap and nginx (10 MB). */
export const UPLOAD_BODY_MAX = 9 * 1024 * 1024;

export type BodyData = { json: unknown } | { raw: RawPayload };

/** Reads at most `max` bytes: refuses early on a declared size and again while streaming. */
export async function readLimited(req: Request, max: number): Promise<Buffer> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > max) throw payloadTooLarge();
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw payloadTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Body reader of an HTTP request, in the shape `runOperation` expects. Called only after the scope check. */
export function httpBodyReader(req: Request) {
  return async (kind: BodyKind, max: number): Promise<BodyData> => {
    const contentType = req.headers.get("content-type");
    if (kind === "json") {
      if (!contentType || !/^application\/json\s*(;|$)/i.test(contentType)) throw unsupportedMediaType();
      const bytes = await readLimited(req, max);
      if (bytes.length === 0) return { json: undefined };
      try {
        return { json: JSON.parse(bytes.toString("utf8")) };
      } catch {
        throw badRequest("invalid_json", "The request body is not valid JSON");
      }
    }
    if (kind === "multipart") {
      if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType)) {
        throw new ApiError(415, "unsupported_media_type", "Content-Type must be multipart/form-data");
      }
      const bytes = await readLimited(req, max);
      try {
        const form = await new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } }).formData();
        return { raw: { kind: "multipart", form } };
      } catch {
        throw badRequest("invalid_multipart", "The multipart body is malformed");
      }
    }
    return { raw: { kind: "raw", bytes: await readLimited(req, max), contentType } };
  };
}
