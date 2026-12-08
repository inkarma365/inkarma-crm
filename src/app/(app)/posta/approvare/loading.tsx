import { Skeleton } from "@/components/ui/skeleton";
import mailDesk from "@/i18n/messages/mail-desk";
import { getT } from "@/i18n/server";

export default async function Loading() {
  const t = await getT(mailDesk);
  return (
    <div aria-busy="true" className="h-full overflow-hidden p-4 md:p-6">
      <span className="sr-only">{t("desk.loadingQueue")}</span>
      <div className="mx-auto grid max-w-7xl gap-5">
        <Skeleton className="h-7 w-64" />
        <div className="grid gap-[22px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <Skeleton className="h-24 w-full lg:h-96" />
          <Skeleton className="h-[32rem] w-full" />
        </div>
      </div>
    </div>
  );
}
