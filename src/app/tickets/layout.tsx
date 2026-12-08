import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CUSTOMER_PAGE_METADATA } from "@/lib/customer-page-metadata";

// Public customer pages: not the team app (no manifest), never indexed, no Referer (the token in
// the URL is the access to the portal).
export const metadata: Metadata = {
  ...CUSTOMER_PAGE_METADATA,
  title: "Assistenza",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default function TicketsLayout({ children }: { children: ReactNode }) {
  return children;
}
