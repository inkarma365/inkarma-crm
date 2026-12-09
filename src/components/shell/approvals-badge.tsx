"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/approvals";
import { cn } from "@/lib/utils";

/*
 * The number of approval requests waiting for the viewer, shared by the sidebar and the bottom bar. The layout
 * gives the first value; afterwards it is read again every minute while the tab is visible (and when
 * it becomes visible), so it stays fresh outside the desk too. The desk itself refreshes the page.
 */
let badge = 0;
let users = 0;
let timer: number | undefined;
const listeners = new Set<() => void>();
const POLL_MS = 60_000;

function set(next: unknown) {
  if (typeof next !== "number" || next === badge) return;
  badge = next;
  listeners.forEach((l) => l());
}

async function read() {
  if (document.visibilityState !== "visible") return;
  try {
    const res = await fetch("/api/approvazioni/conteggio");
    if (res.ok) set(((await res.json()) as { badge?: number }).badge);
  } catch {
    // offline: the badge stays as it was
  }
}

const onVisible = () => void read();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (users++ === 0) {
    timer = window.setInterval(() => void read(), POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (--users === 0) {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

/** Nothing when there is nothing to do. `initial` is the count the server rendered. */
export function ApprovalsBadge({ initial, className }: { initial: number; className?: string }) {
  const t = useT(messages);
  useEffect(() => {
    set(initial);
  }, [initial]);
  const count = useSyncExternalStore(
    subscribe,
    () => badge,
    () => initial,
  );
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] leading-none font-semibold text-brand-foreground tabular-nums",
        className,
      )}
    >
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{t("badge", { count })}</span>
    </span>
  );
}
