"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { justReloadedForUpdate, safeStorage, UPDATE_RELOAD_KEY } from "@/lib/pwa";
import { isStaleDeploymentError, shouldCheckForUpdate, UPDATE_CHECK_INTERVAL_MS } from "@/lib/stale-deploy";

let reloading = false;

/**
 * Reloads once (repeated clicks, toasts and error screens share the guard) and stamps the time so
 * the controller change that follows our own reload is not announced again.
 */
export function reloadForUpdate() {
  if (reloading) return;
  reloading = true;
  safeStorage.set(UPDATE_RELOAD_KEY, String(Date.now()), "session");
  window.location.reload();
}

/** The single "App aggiornata · Ricarica" toast (deduplicated by id, stays until used). */
export function showUpdateToast(description = "Ricarica per usare la nuova versione di inKarma.", title = "App aggiornata") {
  if (reloading) return;
  toast(title, {
    id: "sw-update",
    description,
    duration: Infinity,
    action: { label: "Ricarica", onClick: reloadForUpdate },
  });
}

/**
 * Keeps an open page on the current deploy:
 * - `app`: when a new service worker takes control (skipWaiting + clientsClaim) the toast says
 *   so. The first install (no controller → controller) is ignored, and so is the change right
 *   after our own reload. Browsers look for a new SW only on full navigations, so the page also
 *   asks for an update check when it becomes visible again (at most once a minute) and every
 *   30 minutes: an installed app left open all day still learns about a deploy.
 * - always (customer pages too): a server action or chunk from the previous deploy that the
 *   server no longer knows (unhandled rejection) shows the same toast instead of failing
 *   silently. Errors thrown during render or transitions reach the error boundaries instead
 *   (src/app/error.tsx), which offer the same reload.
 */
export function UpdateToast({ app }: { app: boolean }) {
  useEffect(() => {
    const title = app ? "App aggiornata" : "Pagina aggiornata";
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!isStaleDeploymentError(e.reason)) return;
      e.preventDefault();
      showUpdateToast("È disponibile una nuova versione: ricarica per continuare.", title);
    };
    window.addEventListener("unhandledrejection", onRejection);
    if (!app || !("serviceWorker" in navigator)) {
      return () => window.removeEventListener("unhandledrejection", onRejection);
    }

    const sw = navigator.serviceWorker;
    let hadController = sw.controller !== null;
    const onControllerChange = () => {
      if (!hadController) {
        hadController = true; // first install, nothing to update
        return;
      }
      if (justReloadedForUpdate(safeStorage.get(UPDATE_RELOAD_KEY, "session"), Date.now())) return;
      showUpdateToast();
    };

    let lastCheck = Date.now();
    const checkForUpdate = () => {
      lastCheck = Date.now();
      sw.getRegistration()
        .then((reg) => reg?.update())
        .catch(() => {}); // offline or server down: try again later
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible" && shouldCheckForUpdate(lastCheck, Date.now())) checkForUpdate();
    };
    const timer = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);

    sw.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      sw.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [app]);

  return null;
}
