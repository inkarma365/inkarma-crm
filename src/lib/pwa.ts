/** Client-side PWA helpers. The pure functions are unit tested; the rest touches browser APIs. */

export const INSTALL_DISMISS_KEY = "inkarma:install-dismissed-at";
export const INSTALL_DISMISS_MS = 30 * 24 * 60 * 60 * 1000;
export const UPDATE_RELOAD_KEY = "inkarma:sw-update-reload-at";
const UPDATE_RELOAD_WINDOW_MS = 15_000;

/** True while a "Non ora" (stored as epoch ms) is younger than 30 days. */
export function isDismissed(stored: string | null, now: number): boolean {
  if (!stored || !/^\d+$/.test(stored)) return false;
  return now - Number(stored) < INSTALL_DISMISS_MS;
}

/** iPhone/iPod/iPad, including iPadOS which reports a desktop Mac user agent but has touch. */
export function isIosDevice(ua: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && maxTouchPoints > 1;
}

export type InstallMode = "none" | "prompt" | "ios";

/** Which install help to show: the native prompt (Android/desktop), iOS instructions, or nothing. */
export function installMode(s: { standalone: boolean; ios: boolean; canPrompt: boolean; dismissed: boolean }): InstallMode {
  if (s.standalone || s.dismissed) return "none";
  if (s.canPrompt) return "prompt";
  if (s.ios) return "ios";
  return "none";
}

/** A controller change shortly after our own "Ricarica" is the update we just applied: no new toast. */
export function justReloadedForUpdate(stored: string | null, now: number): boolean {
  if (!stored || !/^\d+$/.test(stored)) return false;
  return now - Number(stored) < UPDATE_RELOAD_WINDOW_MS;
}

/** Runtime caches are cleared on sign-out; Serwist's precache (static build files) is kept. */
export function isRuntimeCacheName(name: string): boolean {
  return !name.startsWith("serwist-precache");
}

// ── Browser-only ─────────────────────────────────────────────────────────────

/** Running as an installed app (Android/desktop display-mode, iOS navigator.standalone). */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.("(display-mode: standalone)").matches === true || nav.standalone === true;
}

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return isIosDevice(navigator.userAgent, navigator.maxTouchPoints ?? 0);
}

/** localStorage that never throws (private mode, blocked storage). */
export const safeStorage = {
  get(key: string, store: "local" | "session" = "local"): string | null {
    try {
      return (store === "local" ? localStorage : sessionStorage).getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string, store: "local" | "session" = "local"): void {
    try {
      (store === "local" ? localStorage : sessionStorage).setItem(key, value);
    } catch {}
  },
};

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);

/**
 * Sign-out cleanup for this device (best effort, bounded so "Esci" never hangs):
 * unsubscribe push, delete the subscription on the server (while the session still exists),
 * clear the runtime caches.
 */
export async function cleanupDeviceOnSignOut(): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    tasks.push(
      (async () => {
        const reg = await withTimeout(navigator.serviceWorker.getRegistration(), 1500);
        const sub = await reg?.pushManager?.getSubscription();
        if (!sub) return;
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      })(),
    );
  }
  if (typeof caches !== "undefined") {
    tasks.push(
      (async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(isRuntimeCacheName).map((n) => caches.delete(n)));
      })(),
    );
  }
  await withTimeout(Promise.allSettled(tasks), 3000);
}
