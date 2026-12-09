"use client";

import { Check, Copy, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { revealShareLinkAction } from "@/app/(app)/file/actions";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import filesShareForm from "@/i18n/messages/files-share-form";
import { copyText } from "./share-result";

/** Copies the generic link of a share (the server decrypts it: the list never carries tokens). */
export function CopyLinkButton({ shareId, disabled, label, iconOnly = false, variant = "outline" }: { shareId: string; disabled?: boolean; label?: string; iconOnly?: boolean; variant?: "outline" | "ghost" | "default" }) {
  const t = useT(filesShareForm);
  const text = label ?? t("copyLink.label");
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  function copy() {
    start(async () => {
      const r = await revealShareLinkAction(shareId);
      if (!r.ok) return void toast.error(r.error);
      if (await copyText(r.url)) {
        setCopied(true);
        toast.success(t("result.copiedToast"));
        window.setTimeout(() => setCopied(false), 2500);
      } else toast.error(t("copyLink.copyFailed"), { description: r.url });
    });
  }
  const Icon = pending ? Loader2 : copied ? Check : Copy;
  return (
    <Button type="button" variant={variant} size={iconOnly ? "icon" : "default"} className={iconOnly ? "size-11 md:size-8" : "h-11 md:h-9"} disabled={disabled || pending} onClick={copy} aria-label={iconOnly ? text : undefined}>
      <Icon className={pending ? "animate-spin" : undefined} aria-hidden />
      {!iconOnly && (copied ? t("copyLink.copied") : text)}
    </Button>
  );
}
