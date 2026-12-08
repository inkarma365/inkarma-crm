"use client";

import { AlertCircle, CheckCircle2, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n/client";
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
import filesUpload from "@/i18n/messages/files-upload";
import { cn } from "@/lib/utils";
import { formatBytes, formatEta, formatSpeed } from "./format";
import { isActiveUpload, overallProgress, type UploadItem } from "./upload-engine";

export function ProgressBar({ value, label, tone = "default" }: { value: number; label: string; tone?: "default" | "error" | "done" }) {
  const pct = Math.round(Math.min(Math.max(value, 0), 1) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-200", tone === "error" ? "bg-destructive" : tone === "done" ? "bg-emerald-600" : "bg-primary")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function statusLine(i: UploadItem, locale: Locale): string {
  const t = tFor(filesUpload, locale);
  switch (i.status) {
    case "in_coda":
      return t("status.waiting");
    case "in_corso": {
      if (i.retrying > 0) return t("status.retrying", { attempt: i.retrying });
      const eta = formatEta(i.etaSeconds, locale);
      return [
        t("status.progress", { sent: formatBytes(i.sentBytes, locale), total: formatBytes(i.size, locale) }),
        i.speedBps > 0 ? formatSpeed(i.speedBps, locale) : "",
        eta ? t("status.eta", { eta }) : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "completato":
      return t("status.done", { size: formatBytes(i.size, locale) });
    case "annullato":
      return t("status.cancelled");
    case "errore":
      return i.error ?? t("status.failed");
  }
}

/** Text for the screen-reader live region: changes at every 10 % of the whole queue and at each file's end. */
export function uploadAnnouncement(items: UploadItem[], locale: Locale = "it"): string {
  if (items.length === 0) return "";
  const t = tFor(filesUpload, locale);
  const active = items.filter(isActiveUpload);
  const failed = items.filter((i) => i.status === "errore");
  if (active.length > 0) {
    const pct = Math.floor((overallProgress(items) * 100) / 10) * 10;
    return t.plural("announce.active", active.length, { percent: pct });
  }
  if (failed.length > 0) return t.plural("announce.failed", failed.length);
  const done = items.filter((i) => i.status === "completato").length;
  return done > 0 ? t.plural("announce.done", done) : "";
}

/** The queue: one row per file with progress, speed, time left, and cancel / retry / dismiss. */
export function UploadPanel({
  items,
  onCancel,
  onRetry,
  onRemove,
  onClear,
  title,
}: {
  items: UploadItem[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onClear?: () => void;
  title?: string;
}) {
  const t = useT(filesUpload);
  const locale = useLocale();
  if (items.length === 0) return <div role="status" aria-live="polite" className="sr-only" />;
  const heading = title ?? t("panel.title");
  const active = items.some(isActiveUpload);
  const hasFinished = items.some((i) => i.status === "completato" || i.status === "annullato");
  return (
    <section aria-label={heading} className="mb-4 rounded-lg border bg-card">
      <div role="status" aria-live="polite" className="sr-only">
        {uploadAnnouncement(items, locale)}
      </div>
      <header className="flex min-h-11 items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="text-sm font-medium">
          {heading}
          {active && <span className="ml-2 font-normal text-muted-foreground tabular-nums">{Math.round(overallProgress(items) * 100)}%</span>}
        </h2>
        {onClear && !active && hasFinished && (
          <Button type="button" variant="ghost" size="sm" className="h-11 md:h-7" onClick={onClear}>
            {t("panel.hideFinished")}
          </Button>
        )}
      </header>
      <ul className="max-h-72 divide-y overflow-y-auto">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3 px-3 py-2.5">
            <span className="mt-0.5 shrink-0" aria-hidden>
              {i.status === "completato" ? (
                <CheckCircle2 className="size-5 text-emerald-600" />
              ) : i.status === "errore" ? (
                <AlertCircle className="size-5 text-destructive" />
              ) : i.status === "in_corso" ? (
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              ) : (
                <span className="block size-5 rounded-full border-2 border-dashed border-muted-foreground/50" />
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="truncate text-sm font-medium" title={i.name}>
                {i.name}
              </p>
              {(i.status === "in_corso" || i.status === "in_coda") && (
                <ProgressBar value={i.size > 0 ? i.sentBytes / i.size : 0} label={t("panel.progressOf", { name: i.name })} />
              )}
              <p className={cn("text-xs text-muted-foreground", i.status === "errore" && "text-destructive")}>{statusLine(i, locale)}</p>
            </div>
            <div className="flex shrink-0 items-center">
              {isActiveUpload(i) ? (
                <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("panel.cancelOf", { name: i.name })} onClick={() => onCancel(i.id)}>
                  <X aria-hidden />
                </Button>
              ) : (
                <>
                  {(i.status === "errore" || i.status === "annullato") && (
                    <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("panel.retryOf", { name: i.name })} onClick={() => onRetry(i.id)}>
                      <RotateCcw aria-hidden />
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("panel.removeOf", { name: i.name })} onClick={() => onRemove(i.id)}>
                    <X aria-hidden />
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
