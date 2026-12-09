import { Skeleton } from "@/components/ui/skeleton";
import { getT } from "@/i18n/server";
import filesPages from "@/i18n/messages/files-pages";

/** Shown while a /file page loads (the first listing is read on the server). */
export default async function Loading() {
  const t = await getT(filesPages);
  return (
    <div aria-busy="true" aria-label={t("loading.label")}>
      <div className="mb-6 space-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="mb-3 h-11 w-full md:h-10" />
      <Skeleton className="mb-3 h-9 w-72 max-w-full" />
      <div className="divide-y rounded-lg border">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-3">
            <Skeleton className="size-5 rounded" />
            <Skeleton className="h-4 flex-1" style={{ maxWidth: `${60 - i * 6}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
