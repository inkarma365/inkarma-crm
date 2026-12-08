import { leadingZeroBits, powInput } from "@/domain/tickets/pow";

export type SolveOptions = {
  salt: string;
  bits: number;
  /** `src/lib/sha256.ts` in the browser; `node:crypto` in tests. */
  sha256: (input: string) => Uint8Array;
  /** Hashes between two yields to the browser (default 4000: a few ms, the page stays responsive). */
  chunk?: number;
  signal?: AbortSignal;
  /** Gives the main thread back (default `setTimeout(0)`). */
  yieldToUi?: () => Promise<void>;
  /** First nonce tried (default 0). */
  start?: number;
};

const defaultYield = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Searches the first decimal nonce with `SHA-256(salt + ":" + nonce)` having `bits` leading zero
 * bits (see `src/domain/tickets/pow.ts`). Runs on the main thread in chunks so typing and scrolling
 * stay smooth. Resolves null when aborted. The server re-checks everything.
 */
export async function solvePow(o: SolveOptions): Promise<string | null> {
  const chunk = o.chunk ?? 4000;
  const yieldToUi = o.yieldToUi ?? defaultYield;
  let n = o.start ?? 0;
  for (;;) {
    if (o.signal?.aborted) return null;
    const end = n + chunk;
    for (; n < end; n++) {
      if (leadingZeroBits(o.sha256(powInput(o.salt, String(n)))) >= o.bits) return String(n);
    }
    await yieldToUi();
  }
}
