import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import { Skeleton } from "@/components/ui/skeleton";

export default async function Loading() {
  const t = await getT(messages);
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only" role="status">
        {t("subscriptionsLoading")}
      </p>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-6 w-full max-w-xl" />
      <div className="divide-y rounded-xl border">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 p-3">
            <Skeleton className="size-6 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="ml-auto h-4 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
