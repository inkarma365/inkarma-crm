"use client";

import { Maximize2, Minimize2, Minus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { Composer, isUntouched, type OpenedDraft } from "./composer";
import { closeWindow, composeHref, openWindow, updateWindow, type ComposeRequest, type DockWindow } from "./dock-logic";
import { setDockDraft } from "./dock-store";

export type { ComposeRequest };

export const COMPOSE_EVENT = "mail:compose";

/** Open a composer from anywhere in the client (reader buttons, keyboard `c`, `r`, `a`, `f`). */
export function openCompose(req: ComposeRequest): void {
  window.dispatchEvent(new CustomEvent<ComposeRequest>(COMPOSE_EVENT, { detail: req }));
}

const headerButton =
  "grid size-8 shrink-0 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Mounted once by `posta/layout.tsx`. On a desktop up to two composers stay open at the bottom right
 * while reading; on a phone the request goes to the full page `/posta/scrivi`.
 */
export function ComposeDockHost() {
  const locale = useLocale();
  const router = useRouter();
  const [windows, setWindows] = useState<DockWindow[]>([]);
  const windowsRef = useRef(windows);
  const opened = useRef(new Map<string, OpenedDraft>());
  const counter = useRef(0);

  const update = useCallback((next: DockWindow[]) => {
    windowsRef.current = next;
    setWindows(next);
  }, []);

  /** The window goes; the draft stays, unless it was made here and never touched. */
  const release = useCallback((key: string, offerReopen = false) => {
    const entry = opened.current.get(key);
    opened.current.delete(key);
    setDockDraft(key, null);
    if (!entry) return;
    const state = entry.session.getSnapshot();
    if (state.discarded || !state.draft) return;
    if (isUntouched(entry)) void entry.session.discard();
    else if (state.draft.status === "bozza" || state.draft.status === "da_approvare") {
      const { id, kind } = state.draft;
      // a new email is in no list: keep a way back to it
      const t = tFor(mailCompose, locale);
      toast(t("dock.saved"), offerReopen ? { action: { label: t("dock.reopen"), onClick: () => openCompose({ kind, draftId: id }) } } : {});
    }
  }, [locale]);

  /**
   * Saves what the window still holds before it goes. A failed save keeps the window open (the text
   * would be lost with it); closing it once more gives up those changes.
   */
  const refused = useRef(new Set<string>());
  const saveBeforeClosing = useCallback(async (key: string): Promise<boolean> => {
    const entry = opened.current.get(key);
    const state = entry?.session.getSnapshot();
    if (!entry || !state || state.discarded || (!state.dirty && !state.conflict) || refused.current.has(key)) return true;
    if (!state.conflict && (await entry.session.save())) return true;
    refused.current.add(key);
    const after = entry.session.getSnapshot();
    const t = tFor(mailCompose, locale);
    toast.error(
      after.conflict
        ? t("dock.closeConflict")
        : after.saveError
          ? t("dock.closeFailedWhy", { error: after.saveError })
          : t("dock.closeFailed"),
    );
    return false;
  }, [locale]);

  const close = useCallback(
    async (key: string) => {
      if (!(await saveBeforeClosing(key))) return;
      refused.current.delete(key);
      release(key, true);
      update(closeWindow(windowsRef.current, key));
    },
    [release, update, saveBeforeClosing],
  );

  useEffect(() => {
    const onCompose = (e: Event) => {
      const request = (e as CustomEvent<ComposeRequest>).detail;
      if (window.matchMedia("(max-width: 767px)").matches) {
        router.push(composeHref(request));
        return;
      }
      const result = openWindow(windowsRef.current, request, `w${++counter.current}`);
      const open = () => {
        if (result.closed) {
          refused.current.delete(result.closed.key);
          release(result.closed.key, true);
        }
        update(result.windows);
      };
      // the oldest window makes room only once its text is saved
      if (!result.closed) open();
      else void saveBeforeClosing(result.closed.key).then((saved) => saved && open());
    };
    window.addEventListener(COMPOSE_EVENT, onCompose);
    return () => window.removeEventListener(COMPOSE_EVENT, onCompose);
  }, [router, release, update, saveBeforeClosing]);

  // leaving the mail area closes the windows (their text is saved on the way out)
  useEffect(() => {
    const entries = opened.current;
    return () => {
      for (const key of [...entries.keys()]) release(key);
    };
  }, [release]);

  if (!windows.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 bottom-0 z-40 flex max-w-[calc(100vw-2rem)] flex-row-reverse items-end gap-3">
      {windows.map((w) => (
        <ComposeWindow
          key={w.key}
          window={w}
          onChange={(patch) => update(updateWindow(windowsRef.current, w.key, patch))}
          onClose={() => void close(w.key)}
          onOpened={(entry) => {
            opened.current.set(w.key, entry);
            setDockDraft(w.key, entry.draft.id);
            update(updateWindow(windowsRef.current, w.key, { draftId: entry.draft.id }));
          }}
          getSession={() => opened.current.get(w.key)}
        />
      ))}
    </div>
  );
}

const noSubscription = () => () => {};

function ComposeWindow({
  window: w,
  onChange,
  onClose,
  onOpened,
  getSession,
}: {
  window: DockWindow;
  onChange: (patch: Partial<DockWindow>) => void;
  onClose: () => void;
  onOpened: (entry: OpenedDraft) => void;
  getSession: () => OpenedDraft | undefined;
}) {
  const t = useT(mailCompose);
  const [entry, setEntry] = useState<OpenedDraft | undefined>(() => getSession());
  const subject = useSyncExternalStore(
    entry?.session.subscribe ?? noSubscription,
    () => entry?.session.getSnapshot().fields?.subject ?? "",
    () => "",
  );
  const title = subject.trim() || t("kind.nuova");

  return (
    <section
      aria-label={t("dock.windowAria", { title })}
      data-mail-compose
      className={cn(
        "pointer-events-auto flex min-w-0 flex-col overflow-hidden rounded-t-xl border bg-background shadow-xl",
        w.minimised
          ? "w-64"
          : w.expanded
            ? "h-[calc(100dvh-4.5rem)] w-[min(52rem,calc(100vw-2rem))]"
            : "h-[640px] max-h-[calc(100dvh-4.5rem)] w-[560px]",
      )}
      onKeyDown={(e) => {
        // Escape never discards: it puts the window aside (fields and menus use it first)
        if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        onChange({ minimised: true });
      }}
    >
      <header className="flex items-center gap-1 border-b bg-muted/60 py-1 pr-1 pl-3">
        <button
          type="button"
          aria-expanded={!w.minimised}
          onClick={() => onChange({ minimised: !w.minimised })}
          className="min-w-0 flex-1 truncate rounded-md py-1 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </button>
        <button
          type="button"
          className={headerButton}
          aria-label={w.minimised ? t("dock.reopenWindow") : t("dock.minimise")}
          onClick={() => onChange({ minimised: !w.minimised })}
        >
          <Minus aria-hidden className="size-4" />
        </button>
        {!w.minimised && (
          <button
            type="button"
            className={headerButton}
            aria-label={w.expanded ? t("dock.shrink") : t("dock.expand")}
            onClick={() => onChange({ expanded: !w.expanded })}
          >
            {w.expanded ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}
          </button>
        )}
        <button type="button" className={headerButton} aria-label={t("dock.close")} onClick={onClose}>
          <X aria-hidden className="size-4" />
        </button>
      </header>
      <div className={cn("min-h-0 flex-1 p-2", w.minimised && "hidden")}>
        <Composer
          request={w.request}
          onOpened={(opened) => {
            setEntry(opened);
            onOpened(opened);
          }}
          onDiscarded={onClose}
        />
      </div>
    </section>
  );
}
