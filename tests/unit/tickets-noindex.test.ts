import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import { readFileSync } from "node:fs";
import path from "node:path";
import nextConfig from "../../next.config";

describe("the domain is never indexed", () => {
  it("sends X-Robots-Tag on every path", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    expect(all?.headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" });
  });
  it("keeps the token pages' own noindex and referrer rules", async () => {
    const rules = await nextConfig.headers!();
    for (const source of ["/s/:path*", "/firma/:path*"]) {
      const r = rules.find((x) => x.source === source);
      expect(r?.headers).toContainEqual({ key: "Referrer-Policy", value: "no-referrer" });
      expect(r?.headers.some((h) => h.key === "X-Robots-Tag" && h.value.includes("noindex"))).toBe(true);
    }
  });
  it("has the global rule first, so the specific ones can only add to it", async () => {
    expect((await nextConfig.headers!())[0].source).toBe("/:path*");
  });
  it("disallows everything in robots.txt, without a sitemap", () => {
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    expect(robots().sitemap).toBeUndefined();
  });
  it("declares noindex in the root layout metadata (the layout needs next/font: its source is read)", () => {
    const src = readFileSync(path.join(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(src).toMatch(/robots:\s*\{\s*index:\s*false,\s*follow:\s*false,\s*nocache:\s*true,\s*googleBot:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}\s*\}/);
  });
});
