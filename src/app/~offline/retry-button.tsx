"use client";

import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { useBrowserLocale } from "@/components/pwa/browser-locale";
import common from "@/i18n/messages/common";
import { tFor } from "@/i18n/translate";

/** "Riprova" reloads the page the user asked for; it also reloads by itself once back online. */
export function RetryButton() {
  const t = tFor(common, useBrowserLocale());
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, []);
  return (
    <Button className="mt-6 min-h-11 px-5" onClick={() => window.location.reload()}>
      <RotateCw aria-hidden />
      {t("retry")}
    </Button>
  );
}
