import type { ReactNode } from "react";
import { CUSTOMER_PAGE_METADATA } from "@/lib/customer-page-metadata";

export const metadata = CUSTOMER_PAGE_METADATA;

export default function SharePageLayout({ children }: { children: ReactNode }) {
  return children;
}
