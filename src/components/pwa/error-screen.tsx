"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import shellPwa from "@/i18n/messages/shell-pwa";
import { justReloadedForUpdate, safeStorage, UPDATE_RELOAD_KEY } from "@/lib/pwa";
import { isStaleDeploymentError } from "@/lib/stale-deploy";
import { reloadForUpdate } from "./update-toast";

/**
 * Error boundary content (src/app/error.tsx, (app)/error.tsx, global-error.tsx). Always offers a
 * full reload (the only way out in an installed iOS app, which has no reload button). Shows no
 * error details in production, only the digest that matches the server log. An error from an
 * older deploy (unknown server action, missing chunk) gets the "nuova versione" copy.
 */
export function ErrorScreen({ error, homeHref }: { error: unknown; homeHref: string | null }) {
  const t = useT(shellPwa);
  const stale = isStaleDeploymentError(error);
  const digest = typeof (error as { digest?: unknown })?.digest === "string" ? (error as { digest: string }).digest : null;
  // after our own "Ricarica" the same error again means a reload does not fix it
  const [repeated, setRepeated] = useState(false);

  useEffect(() => {
    console.error(error);
    // reading sessionStorage after hydration
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRepeated(justReloadedForUpdate(safeStorage.get(UPDATE_RELOAD_KEY, "session"), Date.now()));
  }, [error]);

  return (
    <div role="alert" className="flex min-h-[60dvh] flex-1 items-center justify-center px-6 py-12">
      <div className="flex max-w-md flex-col items-center text-center">
        <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          {stale ? <RotateCw className="size-7" aria-hidden /> : <TriangleAlert className="size-7" aria-hidden />}
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">
          {stale ? t("error.staleTitle") : t("error.title")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {stale ? t("error.staleText") : t("error.text")}
        </p>
        {repeated && (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("error.repeated")}
          </p>
        )}
        {digest && <p className="mt-3 font-mono text-xs text-muted-foreground">{t("error.code", { digest })}</p>}
        {process.env.NODE_ENV !== "production" && error instanceof Error && (
          <pre className="mt-3 max-w-full overflow-auto rounded-md bg-muted p-3 text-left text-xs">{error.message}</pre>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button className="min-h-11 px-5" onClick={reloadForUpdate}>
            <RotateCw aria-hidden />
            {t("error.reload")}
          </Button>
          {homeHref && (
            <Button asChild variant="outline" className="min-h-11 px-5">
              {/* a full navigation: the client router may be the broken part */}
              <a href={homeHref}>{t("error.home")}</a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

