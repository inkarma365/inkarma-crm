import { getT } from "@/i18n/server";
import ticketsPage from "@/i18n/messages/tickets-page";
import { Skeleton } from "@/components/ui/skeleton";

export default async function Loading() {
  const t = await getT(ticketsPage);
  return (
    <div aria-busy="true" aria-label={t("loading")}>
      <Skeleton className="mb-6 h-8 w-44" />
      <div className="mb-4 flex gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-28 rounded-full" />
        ))}
      </div>
      <div className="space-y-px overflow-hidden rounded-xl border">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-[76px] rounded-none" />
        ))}
      </div>
    </div>
  );
}
