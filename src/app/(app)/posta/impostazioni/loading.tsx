import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import { Skeleton } from "@/components/ui/skeleton";

export default async function Loading() {
  const t = await getT(messages);
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">{t("loading")}</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}
