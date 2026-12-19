"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import notesMsg from "@/i18n/messages/notes";

/** Copies a note's text to the clipboard and says how it went. */
export function useCopyNote() {
  const t = useT(notesMsg);
  return useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success(t("copy.done"));
      } catch {
        toast.error(t("copy.failed"));
      }
    },
    [t],
  );
}
