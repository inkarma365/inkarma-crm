import type { MetadataRoute } from "next";

/** The whole domain is a private application: no crawler may index anything. No sitemap either. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
