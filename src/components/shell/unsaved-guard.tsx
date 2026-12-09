"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useT } from "@/i18n/client";
import shellNav from "@/i18n/messages/shell-nav";
import { HISTORY_SENTINEL, setNavGuard } from "@/lib/nav-guard";

/*
 * Back sentinel bookkeeping, shared by every guard instance (it describes the window's history,
 * which outlives a component: React StrictMode, "Fatto" unmounting the guard, a re-mount).
 *
 * - `sentinelHref`: URL of the extra entry we pushed, while it is the current entry. Tracked here,
 *   not only in history.state, because Next rewrites the current entry's state (replaceState after
 *   a server action revalidates) and drops our key.
 * - `pending`: our own history.back() calls not landed yet, oldest first, each with what to run
 *   once it lands. A popstate while one is pending is ours, never the user's Back: no dialog.
 */
let sentinelHref: string | null = null;
const pending: Array<(() => void) | null> = [];
let current: { onUserPop: () => void; onSettled: () => void } | null = null;
let listening = false;

const onSentinel = () => sentinelHref !== null && window.location.href === sentinelHref;

function pushSentinel() {
  window.history.pushState({ ...window.history.state, [HISTORY_SENTINEL]: true }, "", window.location.href);
  sentinelHref = window.location.href;
}

/** Steps back off the sentinel; `then` runs once the traversal has landed. */
function popSentinel(then: (() => void) | null) {
  pending.push(then);
  window.history.back();
}

/** Runs `go` after the pending self-traversals (if any), else now. */
function afterPending(go: () => void) {
  if (pending.length === 0) return go();
  const i = pending.length - 1;
  const prev = pending[i];
  pending[i] = () => {
    prev?.();
    go();
  };
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("popstate", () => {
    sentinelHref = (window.history.state as Record<string, unknown> | null)?.[HISTORY_SENTINEL] ? window.location.href : null;
    if (pending.length > 0) {
      pending.shift()?.();
      current?.onSettled();
    } else {
      current?.onUserPop();
    }
  });
}

/** "/impostazioni/condizioni" → "/impostazioni"; "/clienti" → "/". */
function parentOf(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  return parts.length > 1 ? `/${parts.slice(0, -1).join("/")}` : "/";
}

type Ask = { leave: () => void; fromBack: boolean };

/**
 * While `dirty`, leaving the page asks first ("Resta" / "Esci senza salvare"):
 * - reload or closing the tab: the browser's own prompt (beforeunload);
 * - in-app links (sidebar, bottom bar, menus): caught in the capture phase, before Next's <Link>;
 * - the ⌘K palette and "Esci": through `guardedNavigate` (src/lib/nav-guard.ts);
 * - browser Back, Android Back, the iOS swipe: an extra history entry for this same URL sits on
 *   top while dirty, so Back only pops it (no navigation) and the dialog opens; "Resta" puts it back,
 *   "Esci senza salvare" goes back for real (or to the parent page when this is the tab's first
 *   page). It is removed again when the page is saved or reset.
 */
export function UnsavedGuard({
  dirty,
  title,
  description,
  fallbackHref,
}: {
  dirty: boolean;
  /** Default: the shared "Modifiche non salvate" text. */
  title?: string;
  description?: string;
  /** Where "Esci senza salvare" goes when there is no previous page (default: the parent path). */
  fallbackHref?: string;
}) {
  const t = useT(shellNav);
  const router = useRouter();
  const pathname = usePathname();
  const [ask, setAsk] = useState<Ask | null>(null);
  const dirtyRef = useRef(dirty);
  /** Set once the user chose to leave: nothing may re-arm the sentinel after that. */
  const leavingRef = useRef(false);
  const mountedRef = useRef(false);
  /** URL of the guarded page (the entry under the sentinel). */
  const pageHrefRef = useRef<string | null>(null);
  const fallbackRef = useRef(fallbackHref ?? parentOf(pathname));
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    fallbackRef.current = fallbackHref ?? parentOf(pathname);
  }, [fallbackHref, pathname]);

  useEffect(() => {
    mountedRef.current = true;
    listen();
    const rearm = () => {
      if (!dirtyRef.current || leavingRef.current || pending.length > 0 || onSentinel()) return;
      if (window.location.href !== pageHrefRef.current) return;
      pushSentinel();
    };
    /** Leave by "Esci senza salvare" after a Back (the sentinel is already gone). */
    const backForReal = () => {
      dirtyRef.current = false;
      leavingRef.current = true;
      const canGoBack = (window as { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack;
      if (canGoBack === false) return router.push(fallbackRef.current);
      const before = window.location.href;
      window.history.back(); // its popstate finds the page clean: no dialog
      // no Navigation API (WebKit): if nothing happened, this was the tab's first page
      if (canGoBack === undefined) {
        window.setTimeout(() => {
          if (mountedRef.current && window.location.href === before) router.push(fallbackRef.current);
        }, 400);
      }
    };
    const me = {
      onUserPop: () => {
        // the Back popped the sentinel: still on this page, with its state; ask
        if (!dirtyRef.current || leavingRef.current || window.location.href !== pageHrefRef.current) return;
        setAsk({ leave: backForReal, fromBack: true });
      },
      // one of our own traversals landed: put the sentinel back if the page got dirty again meanwhile
      onSettled: rearm,
    };
    current = me;

    /** Drops the Back sentinel (if it is on top), then runs `go`. */
    const leaveThen = (go: () => void) => {
      dirtyRef.current = false;
      leavingRef.current = true;
      if (pending.length > 0) return afterPending(go);
      if (onSentinel()) return popSentinel(go);
      go();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // capture phase on document: runs before Next's <Link> handler (React listens on the root)
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      const href = url.pathname + url.search + url.hash;
      setAsk({ leave: () => leaveThen(() => router.push(href)), fromBack: false });
    };
    const uninstall = setNavGuard((proceed) => {
      if (!dirtyRef.current) return false;
      setAsk({ leave: () => leaveThen(proceed), fromBack: false });
      return true;
    });
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      mountedRef.current = false;
      if (current === me) current = null;
      uninstall();
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      // unmounted while the sentinel is on top (e.g. "Fatto"): one Back must leave the page again
      if (!leavingRef.current && pending.length === 0 && onSentinel()) popSentinel(null);
    };
  }, [router]);

  useEffect(() => {
    if (dirty) {
      leavingRef.current = false;
      pageHrefRef.current = window.location.href; // same URL on the page entry and on the sentinel
      // a traversal of ours still landing (fast change + undo + change): onSettled re-arms then
      if (pending.length === 0 && !onSentinel()) pushSentinel();
    } else if (!leavingRef.current && pending.length === 0 && onSentinel()) {
      // saved or reset: one Back must leave the page again
      popSentinel(null);
    }
  }, [dirty]);

  function stay() {
    if (ask?.fromBack && dirtyRef.current && pending.length === 0 && !onSentinel()) pushSentinel();
    setAsk(null);
  }

  return (
    <AlertDialog open={ask !== null} onOpenChange={(o) => !o && stay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title ?? t("guard.title")}</AlertDialogTitle>
          <AlertDialogDescription>{description ?? t("guard.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-8">{t("guard.stay")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="h-11 md:h-8"
            onClick={() => {
              const leave = ask?.leave;
              setAsk(null);
              leave?.();
            }}
          >
            {t("guard.leave")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
