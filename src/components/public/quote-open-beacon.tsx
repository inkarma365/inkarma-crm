"use client";

import { useEffect } from "react";

/** The page must be visible this long before the visit counts as an open (scanners never wait). */
export const BEACON_DELAY_MS = 1500;

/**
 * Reports an open of the quote link: after hydration, once the page has been visible for 1.5 s
 * (a page loaded in a hidden tab waits for it to become visible), one POST per browser tab.
 */
export function QuoteOpenBeacon({ token, source }: { token: string; source: "preventivo" | "progetto" }) {
  useEffect(() => {
    const key = `quote-open:${token}`;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch {
      /* storage blocked: the server dedups repeat opens anyway */
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sent = false;
    const send = () => {
      if (sent) return;
      sent = true;
      document.removeEventListener("visibilitychange", check);
      try {
        sessionStorage.setItem(key, "1");
      } catch {
        /* see above */
      }
      void fetch(`/api/preventivo/${encodeURIComponent(token)}/open`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      }).catch(() => undefined);
    };
    function check() {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(send, BEACON_DELAY_MS);
    }
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [token, source]);
  return null;
}
