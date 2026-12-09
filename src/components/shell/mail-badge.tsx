"use client";

import { useSyncExternalStore } from "react";
import { useT } from "@/i18n/client";
import shellNav from "@/i18n/messages/shell-nav";
import { cn } from "@/lib/utils";

/*
 * One number shared by the sidebar and the bottom bar: read once, then kept up to date by the mail
 * client (`mail:counts`) and by the composer (`mail:drafts`).
 */
let badge = 0;
let started = false;
const listeners = new Set<() => void>();

function set(next: unknown) {
  if (typeof next !== "number" || next === badge) return;
  badge = next;
  listeners.forEach((l) => l());
}

async function read() {
  try {
    const res = await fetch("/api/posta/messaggi/conteggi");
    if (res.ok) set(((await res.json()) as { badge?: number }).badge);
  } catch {
    // offline: the badge stays as it was
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    window.addEventListener("mail:counts", (e) => set((e as CustomEvent<{ badge?: number }>).detail?.badge));
    window.addEventListener("mail:drafts", () => void read());
    void read();
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Nothing when there is nothing to do. */
export function MailBadge({ className }: { className?: string }) {
  const t = useT(shellNav);
  const count = useSyncExternalStore(
    subscribe,
    () => badge,
    () => 0,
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
      <span className="sr-only">{t("badge.pending", { count })}</span>
    </span>
  );
}
