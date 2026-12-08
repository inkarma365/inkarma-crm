"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";

export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  const t = useT(mailClient);
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        {t("skeleton.list")}
      </span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="space-y-2 border-b px-4 py-3">
          <div className="flex justify-between gap-6">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3.5 w-10" />
          </div>
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      ))}
    </div>
  );
}

export function ReaderSkeleton() {
  const t = useT(mailClient);
  return (
    <div aria-busy="true" className="space-y-4 p-4 md:p-6">
      <span className="sr-only" role="status">
        {t("skeleton.reader")}
      </span>
      <Skeleton className="h-6 w-2/3" />
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
      </div>
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

export function MailSkeleton() {
  return (
    <div className="@container/mail flex h-full min-h-0">
      <div aria-hidden className="hidden w-16 shrink-0 space-y-2 border-r p-3 @min-[840px]/mail:block @min-[1100px]/mail:w-62">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
      <div className="w-full shrink-0 border-r md:@min-[640px]/mail:w-80 md:@min-[840px]/mail:w-90 md:@min-[1100px]/mail:w-100">
        <ListSkeleton />
      </div>
      <div className="hidden flex-1 md:@min-[640px]/mail:block">
        <div className="h-full" />
      </div>
    </div>
  );
}
