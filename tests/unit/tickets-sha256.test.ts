import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256 } from "@/lib/sha256";

const node = (s: string) => new Uint8Array(createHash("sha256").update(s, "utf8").digest());

describe("sha256 (pure JS, for the browser proof-of-work)", () => {
  it("matches the known vectors", () => {
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    expect(hex(sha256(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hex(sha256("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(hex(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("matches node:crypto for many random inputs (every length around block boundaries, ASCII and not)", () => {
    for (let len = 0; len <= 200; len++) {
      const s = "x".repeat(len);
      expect(sha256(s)).toEqual(node(s));
    }
    for (let i = 0; i < 300; i++) {
      const s = randomBytes(1 + (i % 150)).toString("base64");
      expect(sha256(s)).toEqual(node(s));
    }
  });

  it("handles non-ASCII text, emoji, long inputs and returns a fresh array each time", () => {
    for (const s of ["perché è così: àèìòù ß", "日本語のテキスト", "emoji 😀🎉 mix", "ñ".repeat(500), "a:123456789012", "\u0000\u0001\u007f"]) {
      expect(sha256(s)).toEqual(node(s));
    }
    const a = sha256("one");
    const b = sha256("two");
    expect(a).not.toBe(b);
    expect(a).toEqual(node("one"));
    expect(a).toHaveLength(32);
  });

  it("is fast enough for a 17-bit proof-of-work (best of three rounds, loose bound for loaded machines)", () => {
    const n = 20_000;
    let best = 0;
    for (let round = 0; round < 3; round++) {
      const start = performance.now();
      for (let i = 0; i < n; i++) sha256(`AbCdEfGhIjKlMnOp:${i}`);
      best = Math.max(best, n / ((performance.now() - start) / 1000));
    }
    // A real run does several hundred thousand per second; the bound only catches an accidental O(n^2).
    expect(best).toBeGreaterThan(20_000);
  });
});
