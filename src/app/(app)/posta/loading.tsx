"use client";

import { usePathname } from "next/navigation";
import { MailSkeleton } from "@/components/mail/client/skeletons";
import { isFullBleed } from "@/components/shell/main-frame";
import { Skeleton } from "@/components/ui/skeleton";

/** Also covers the pages with the normal layout under /posta (settings, subscriptions). */
export default function Loading() {
  if (isFullBleed(usePathname())) return <MailSkeleton />;
  return (
    <div aria-busy="true" className="space-y-4">
      <span className="sr-only" role="status">
        Caricamento…
      </span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
