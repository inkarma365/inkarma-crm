"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { projectTypeLabel } from "@/domain/catalog";
import type { StoredDraft } from "@/domain/intake";
import { formatDateTime } from "@/lib/format";

/** "Hai una bozza non salvata": a stored intake draft, offered until the user resumes or discards it. */
export function DraftOffer({ offer, onResume, onDiscard }: { offer: StoredDraft; onResume: () => void; onDiscard: () => void }) {
  const d = offer.draft;
  const summary = [d.customer?.name, d.title.trim(), d.projectType && projectTypeLabel(d.workspace, d.projectType)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      role="region"
      aria-label="Bozza non salvata"
      className="flex flex-col gap-3 rounded-xl border border-brand/30 bg-brand/5 p-3 sm:flex-row sm:items-center md:p-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <History className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">Hai una bozza non salvata</p>
          <p className="text-sm text-muted-foreground">
            {offer.ignoredOnce
              ? "Hai già creato un progetto senza riprenderla: se ne salvi un'altra, questa bozza verrà scartata."
              : "Quello che scrivi ora viene salvato a parte: la bozza resta qui finché non scegli."}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {offer.savedAt.getTime() > 0 && `${formatDateTime(offer.savedAt)} · `}
            {summary || "Progetto iniziato"}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onDiscard}>
          Scarta
        </Button>
        <Button type="button" className="h-11 md:h-8" onClick={onResume}>
          Riprendi bozza
        </Button>
      </div>
    </div>
  );
}
