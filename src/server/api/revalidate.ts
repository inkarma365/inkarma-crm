import { revalidatePath } from "next/cache";

/**
 * `revalidatePath` for API writes. Outside a Next request (unit tests, scripts) it is a no-op, and a
 * failing revalidation never fails the write that already happened.
 */
export function revalidateSafe(path: string): void {
  if (process.env.VITEST) return;
  try {
    revalidatePath(path);
  } catch (e) {
    console.error("[api] revalidatePath failed:", e instanceof Error ? e.message : e);
  }
}
