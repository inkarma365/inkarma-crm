"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useHydrated } from "@/hooks/use-hydrated";
import { addNoteAction } from "@/app/(app)/progetti/[id]/actions";
import { useT } from "@/i18n/client";
import jobsDetail from "@/i18n/messages/jobs-detail";

/** Internal note composer (Ctrl/⌘+Enter to add). Notes are never shown to the customer. */
export function NoteComposer({ jobId }: { jobId: string }) {
  const hydrated = useHydrated();
  const t = useT(jobsDetail);
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();

  function submit() {
    if (!body.trim() || pending) return;
    start(async () => {
      const r = await addNoteAction(jobId, body);
      if (r.ok) setBody("");
      else toast.error(r.error);
    });
  }

  return (
    <form
      data-hydrated={hydrated}
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label={t("notes.label")}
        placeholder={t("notes.placeholder")}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        maxLength={5000}
        className="min-h-20 resize-y"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{t("notes.internal")}</p>
        <Button type="submit" className="h-11 md:h-9" disabled={!hydrated || pending || !body.trim()}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("notes.add")}
        </Button>
      </div>
    </form>
  );
}
