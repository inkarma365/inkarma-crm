import { z } from "zod";
import { ApiError } from "./errors";

/** Default and maximum page size of every list (docs/api/DESIGN.md §8). */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;

/** `limit` query parameter. Coerced so MCP (JSON numbers) and HTTP (strings) both work. */
export const limitParam = z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);

/** `cursor` query parameter: opaque to the client. */
export const cursorParam = z.string().min(1).max(512).optional();

/** `{ items, nextCursor }`: `nextCursor` is null on the last page. */
export const pageOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/** Opaque cursor: base64url of the JSON of the keyset position. */
export function encodeCursor(position: unknown): string {
  return Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
}

/** Reads a cursor made by `encodeCursor`; anything else is a 400 `invalid_cursor`. */
export function decodeCursor<S extends z.ZodType>(cursor: string, schema: S): z.output<S> {
  const bad = () => new ApiError(400, "invalid_cursor", "The cursor is not valid: restart from the first page");
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    if (!parsed.success) throw bad();
    return parsed.data;
  } catch (e) {
    throw e instanceof ApiError ? e : bad();
  }
}
