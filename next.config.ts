import type { NextConfig } from "next";

/** sharp and its platform binaries (@img/sharp-<os>-<arch>): never loaded, never shipped. */
const NATIVE_IMAGE_LIBS = ["**/node_modules/sharp/**/*", "**/node_modules/@img/**/*"];

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    authInterrupts: true,
    // photo/scan uploads go through server actions: 8 MB files + multipart overhead
    serverActions: { bodySizeLimit: "9mb" },
    // the proxy buffers request bodies up to this size and silently truncates beyond it (default
    // 10 MB): customer documents are up to 15 MB (+ multipart), drive upload chunks are 8 MB
    proxyClientMaxBodySize: "16mb",
  },
  images: { unoptimized: true },
  // fontkit (glyph coverage for printed text, src/pdf/glyphs.ts) stays a plain Node require, like
  // @react-pdf/renderer which Next already externalizes and which depends on it
  serverExternalPackages: ["fontkit"],
  // PDF fonts are read with fs at runtime (src/pdf/fonts.ts): copy them into the standalone output
  // for every route that renders a PDF (receipt/labels routes, and the job page's email action).
  outputFileTracingIncludes: {
    "/api/jobs/**": ["./assets/fonts/**/*"],
    "/progetti/**": ["./assets/fonts/**/*"],
    "/impostazioni/**": ["./assets/fonts/**/*"], // conditions PDF preview
  },
  // No native binaries in the release (built on Windows, run on Linux): Next traces sharp (and its
  // platform package, e.g. @img/sharp-win32-x64/*.node) for the image optimizer, which
  // images.unoptimized never uses. The production server trace only honours the "next-server" key;
  // "/*" covers the route traces. scripts/deploy.sh fails if any *.node file is still in the release.
  outputFileTracingExcludes: {
    "next-server": NATIVE_IMAGE_LIBS,
    "/*": NATIVE_IMAGE_LIBS,
  },
  async headers() {
    return [
      {
        // customer status page: the token in the URL must not leak via Referer, nor be indexed
        source: "/s/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // remote signature page: same rules (the token in the URL is the access)
        source: "/firma/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      // Only globals.css (Tailwind): "*.css" would also swallow CSS Modules (health.module.css) and,
      // with `as: "*.css"`, turn them into global styles whose class-name exports are undefined.
      "globals.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
