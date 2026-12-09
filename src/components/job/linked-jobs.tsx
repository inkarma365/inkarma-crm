import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { categoryColorClass } from "@/domain/categories";
import { projectHref } from "@/domain/paths";
import { cn } from "@/lib/utils";
import type { LinkedJob } from "@/server/job-page";
import { getT } from "@/i18n/server";
import jobsDetail from "@/i18n/messages/jobs-detail";
import labels from "@/i18n/messages/labels";
import { StatusBadge } from "./status-badge";

/** Linked projects in both directions + "Crea progetto collegato" (pre-fills customer and link). */
export async function LinkedJobs({ jobId, linked }: { jobId: string; linked: LinkedJob[] }) {
  const t = await getT(jobsDetail);
  const tl = await getT(labels);
  return (
    <div className="space-y-3">
      {linked.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("linked.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {linked.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn("size-2 rounded-full", categoryColorClass(l.categories[0]?.color).dot)} aria-hidden />
              <Link href={projectHref(l.id)} className="inline-flex min-h-11 items-center font-mono text-sm font-medium underline-offset-4 hover:underline md:min-h-0">
                {l.code}
              </Link>
              <span className="min-w-0 truncate text-sm">{l.title}</span>
              <span className="text-xs text-muted-foreground">{l.categories.map((c) => c.label).join(", ")}</span>
              <StatusBadge status={l.status} className="h-5 px-2" labelText={tl(`status.${l.status}`)} />
            </li>
          ))}
        </ul>
      )}
      <Button asChild variant="outline" size="sm" className="h-11 w-full md:h-8 md:w-auto">
        <Link href={`/progetti/nuovo?da=${jobId}`}>
          <Plus aria-hidden />
          {t("linked.create")}
        </Link>
      </Button>
    </div>
  );
}
