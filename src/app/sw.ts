/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Service worker, bundled by @serwist/turbopack (src/app/serwist/[path]/route.ts) and served at
// /serwist/sw.js with scope "/". Caching policy: src/lib/sw-policy.ts (no customer data cached).
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { CacheFirst, ExpirationPlugin, NetworkOnly, Serwist, StaleWhileRevalidate } from "serwist";
import { cacheRuleFor, notificationTarget, RUNTIME_CACHE } from "@/lib/sw-policy";

// `self.__SW_MANIFEST` is replaced at build time by the precache manifest.
declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const origin = self.location.origin;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  // Not Serwist's defaultCache: it would cache pages, RSC payloads and API JSON (customer data).
  runtimeCaching: [
    {
      matcher: ({ url }) => cacheRuleFor(url, origin) === "static-immutable",
      handler: new CacheFirst({
        cacheName: RUNTIME_CACHE.immutable,
        plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60, maxAgeFrom: "last-used" })],
      }),
    },
    {
      matcher: ({ url }) => cacheRuleFor(url, origin) === "static-revalidate",
      handler: new StaleWhileRevalidate({
        cacheName: RUNTIME_CACHE.assets,
        plugins: [new ExpirationPlugin({ maxEntries: 32, maxAgeSeconds: 30 * 24 * 60 * 60 })],
      }),
    },
    // everything else (authenticated HTML, RSC, /api/*, /s/*, /firma/*, files): network only
    { matcher: () => true, handler: new NetworkOnly() },
  ],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

type PushData = { title?: unknown; body?: unknown; url?: unknown; tag?: unknown; badge?: unknown };

function readPush(event: PushEvent): PushData {
  try {
    return (event.data?.json() as PushData) ?? {};
  } catch {
    return { body: event.data?.text() };
  }
}

async function updateBadge(badge: unknown) {
  if (typeof badge !== "number" || !Number.isFinite(badge)) return;
  const nav = self.navigator as WorkerNavigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (badge > 0) await nav.setAppBadge?.(Math.floor(badge));
    else await nav.clearAppBadge?.();
  } catch {}
}

self.addEventListener("push", (event) => {
  const data = readPush(event);
  const title = typeof data.title === "string" && data.title ? data.title : "inKarma";
  const url = typeof data.url === "string" ? data.url : "/";
  const tag = typeof data.tag === "string" && data.tag ? data.tag : undefined;
  event.waitUntil(
    Promise.all([
      // iOS and Chrome require a visible notification for every push
      self.registration.showNotification(title, {
        body: typeof data.body === "string" ? data.body : "",
        icon: "/icons/192.png",
        badge: "/icons/badge-72.png",
        data: { url },
        tag,
        // a replaced notification (same job) still alerts
        ...(tag ? { renotify: true } : {}),
        lang: "it",
      } as NotificationOptions),
      updateBadge(data.badge),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = notificationTarget((event.notification.data as { url?: unknown } | null)?.url, origin);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = windows.find((c) => new URL(c.url).origin === origin);
      if (client) {
        const focused = await client.focus();
        try {
          await (focused ?? client).navigate(target);
          return;
        } catch {
          // uncontrolled client: navigate() rejects, open a new window instead
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

serwist.addEventListeners();
