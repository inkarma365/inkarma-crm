"use client";

import { Check, Copy, ExternalLink, Link2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import filesShareForm from "@/i18n/messages/files-share-form";

/** Copies text to the clipboard; falls back to a hidden textarea where the async API is missing (plain http, old WebView). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** The link just created, with "Copia". Shown at the end of "Condividi" and of "Nuovo trasferimento". */
export function ShareResult({ url, shareId, summary, onClose }: { url: string; shareId: string; summary?: string; onClose?: () => void }) {
  const t = useT(filesShareForm);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function copy() {
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      toast.success(t("result.copiedToast"));
      window.setTimeout(() => setCopied(false), 2500);
    } else {
      inputRef.current?.select();
      toast.error(t("result.copyFailed"));
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3 rounded-lg border border-emerald-600/30 bg-emerald-500/5 p-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-700 dark:text-emerald-400">
          <Check className="size-5" aria-hidden />
        </span>
        <p className="text-sm font-medium" role="status">
          {summary ?? t("result.ready")}
        </p>
      </div>
      <div className="grid gap-2">
        <label htmlFor="share-url" className="text-sm font-medium">
          {t("result.share")}
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="share-url" ref={inputRef} readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="h-11 pl-8 md:h-9" />
          </div>
          <Button type="button" className="h-11 md:h-9" onClick={copy}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? t("result.copied") : t("result.copy")}
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button asChild variant="outline" className="h-11 md:h-9">
          <Link href={`/file/condivisioni/${shareId}`}>
            <ExternalLink aria-hidden />
            {t("result.seeWho")}
          </Link>
        </Button>
        {onClose && (
          <Button type="button" className="h-11 md:h-9" onClick={onClose}>
            {t("result.done")}
          </Button>
        )}
      </div>
    </div>
  );
}
