import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { WS_DOT } from "@/components/shell/nav-items";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { projectHref } from "@/domain/paths";
import { cn } from "@/lib/utils";
import type { LinkedJob } from "@/server/job-page";
import { StatusBadge } from "./status-badge";

/** Linked projects in both directions + "Crea progetto collegato" (pre-fills customer and link). */
export function LinkedJobs({ jobId, workspace, linked }: { jobId: string; workspace: Workspace; linked: LinkedJob[] }) {
  return (
    <div className="space-y-3">
      {linked.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessun progetto collegato.</p>
      ) : (
        <ul className="space-y-2">
          {linked.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn("size-2 rounded-full", WS_DOT[l.workspace])} aria-hidden />
              <Link href={projectHref(l.id)} className="inline-flex min-h-11 items-center font-mono text-sm font-medium underline-offset-4 hover:underline md:min-h-0">
                {l.code}
              </Link>
              <span className="min-w-0 truncate text-sm">{l.title}</span>
              <span className="text-xs text-muted-foreground">{WORKSPACES[l.workspace].label}</span>
              <StatusBadge status={l.status} className="h-5 px-2" />
            </li>
          ))}
        </ul>
      )}
      <Button asChild variant="outline" size="sm" className="h-11 w-full md:h-8 md:w-auto">
        <Link href={`/w/${workspace}/nuova?da=${jobId}`}>
          <Plus aria-hidden />
          Crea progetto collegato
        </Link>
      </Button>
    </div>
  );
}
