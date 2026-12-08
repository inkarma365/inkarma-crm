"use client";

/**
 * Live updates (`GET /api/posta/eventi`). `connectMailEvents` keeps the stream open: it reconnects
 * with a growing pause (the server also closes it every 30 minutes), asks for a refresh after every
 * reconnection, and polls once a minute while there is no connection. `MailProvider` runs one for
 * the whole module; components listen with `useMailSignals`.
 */
import { createContext, useContext, useEffect, useRef } from "react";
import type { MailEvent } from "@/domain/mail/types";
import type { MailCounts } from "@/server/mail/queries";

export type MailSignal = { type: "event"; event: MailEvent } | { type: "refresh"; reason: "reconnect" | "poll" | "visible" };

type Source = {
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  close(): void;
};

export type ConnectOptions = {
  onSignal: (signal: MailSignal) => void;
  createSource?: (url: string) => Source;
};

export const EVENTS_URL = "/api/posta/eventi";
export const POLL_MS = 60_000;
const MAX_PAUSE_MS = 30_000;

export const reconnectPause = (attempt: number): number => Math.min(MAX_PAUSE_MS, 1000 * 2 ** attempt);

/** Opens the stream; returns the function that closes it. */
export function connectMailEvents({ onSignal, createSource }: ConnectOptions): () => void {
  const create = createSource ?? ((url: string) => new EventSource(url) as unknown as Source);
  let source: Source | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let attempt = 0;
  let lost = false;
  let stopped = false;

  const open = () => {
    if (stopped) return;
    source = create(EVENTS_URL);
    source.onopen = () => {
      attempt = 0;
      clearInterval(poll);
      poll = undefined;
      if (lost) onSignal({ type: "refresh", reason: "reconnect" });
      lost = false;
    };
    source.onmessage = (e) => {
      let event: MailEvent;
      try {
        event = JSON.parse(e.data) as MailEvent;
      } catch {
        return;
      }
      if (event && typeof event.type === "string") onSignal({ type: "event", event });
    };
    source.onerror = () => {
      source?.close();
      source = null;
      lost = true;
      poll ??= setInterval(() => onSignal({ type: "refresh", reason: "poll" }), POLL_MS);
      clearTimeout(retry);
      retry = setTimeout(open, reconnectPause(attempt++));
    };
  };
  open();

  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(poll);
    source?.close();
    source = null;
  };
}

export type MailContextValue = {
  /** Null until a page or the first request provides them. */
  counts: MailCounts | null;
  /** Counters computed by a Server Component: newer than what the provider has. */
  seedCounts: (counts: MailCounts) => void;
  refreshCounts: () => void;
  subscribe: (listener: (signal: MailSignal) => void) => () => void;
};

export const MailContext = createContext<MailContextValue | null>(null);

export function useMail(): MailContextValue {
  const value = useContext(MailContext);
  if (!value) throw new Error("MailProvider mancante");
  return value;
}

export function useMailSignals(listener: (signal: MailSignal) => void): void {
  const { subscribe } = useMail();
  const ref = useRef(listener);
  useEffect(() => {
    ref.current = listener;
  });
  useEffect(() => subscribe((signal) => ref.current(signal)), [subscribe]);
}

/** The event F's navigation badge listens to. */
export const COUNTS_EVENT = "mail:counts";
