"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MailCounts } from "@/server/mail/queries";
import { COUNTS_EVENT, MailContext, connectMailEvents, type MailSignal } from "./use-mail-events";

const COUNTS_DELAY_MS = 500;

/** One live connection and one set of counters for every screen under `/posta`. */
export function MailProvider({ children, fontClass }: { children: React.ReactNode; fontClass: string }) {
  // dialogs and menus are portals outside this tree: they need the letter face too
  useEffect(() => {
    const classes = fontClass.split(" ").filter(Boolean);
    document.body.classList.add(...classes);
    return () => document.body.classList.remove(...classes);
  }, [fontClass]);

  const [counts, setCounts] = useState<MailCounts | null>(null);
  const listeners = useRef(new Set<(signal: MailSignal) => void>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sequence = useRef(0);

  const apply = useCallback((next: MailCounts) => {
    setCounts(next);
    window.dispatchEvent(new CustomEvent(COUNTS_EVENT, { detail: { badge: next.badge } }));
  }, []);

  const seedCounts = useCallback(
    (next: MailCounts) => {
      sequence.current++;
      apply(next);
    },
    [apply],
  );

  // several events arrive together (one action touches rows and folders): one request for all
  const refreshCounts = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const mine = ++sequence.current;
      try {
        const res = await fetch("/api/posta/messaggi/conteggi", { cache: "no-store" });
        if (!res.ok) return;
        const next = (await res.json()) as MailCounts;
        if (mine === sequence.current) apply(next);
      } catch {
        // offline: the next event or the next poll tries again
      }
    }, COUNTS_DELAY_MS);
  }, [apply]);

  const subscribe = useCallback((listener: (signal: MailSignal) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    const emit = (signal: MailSignal) => {
      refreshCounts(); // also for account:sync: a mailbox that starts failing changes the rail
      for (const listener of listeners.current) listener(signal);
    };
    const close = connectMailEvents({ onSignal: emit });
    const onVisible = () => {
      if (document.visibilityState === "visible") emit({ type: "refresh", reason: "visible" });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      close();
      clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshCounts]);

  const value = useMemo(() => ({ counts, seedCounts, refreshCounts, subscribe }), [counts, seedCounts, refreshCounts, subscribe]);
  return (
    <MailContext.Provider value={value}>
      <div className={`${fontClass} contents`}>{children}</div>
    </MailContext.Provider>
  );
}
