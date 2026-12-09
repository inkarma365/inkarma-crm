"use client";

import { WifiOff } from "lucide-react";
import { useBrowserLocale } from "@/components/pwa/browser-locale";
import { tFor } from "@/i18n/translate";
import shellPwa from "@/i18n/messages/shell-pwa";
import { RetryButton } from "./retry-button";

/** The offline screen text, in the language the browser last used (Italian in the static HTML). */
export function OfflineContent() {
  const locale = useBrowserLocale();
  const t = tFor(shellPwa, locale);
  return (
    <main className="flex min-h-dvh flex-1 items-center justify-center px-6 py-12">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <WifiOff className="size-7" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{t("offline.title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("offline.text")}</p>
        <p className="mt-2 text-sm text-muted-foreground">{t("offline.reconnect")}</p>
        <RetryButton />
      </div>
    </main>
  );
}
