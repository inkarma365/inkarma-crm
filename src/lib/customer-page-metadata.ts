import type { Metadata } from "next";

/**
 * Customer pages (/s/*, /firma/*) are not the team app: no manifest link (Chrome would offer to
 * install "inKarma CRM" to customers) and no Apple web-app meta. Overrides the root layout's.
 */
export const CUSTOMER_PAGE_METADATA: Metadata = { manifest: null, appleWebApp: null };
