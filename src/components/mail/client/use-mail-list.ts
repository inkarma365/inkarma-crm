"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import type { MessagePage } from "@/server/mail/queries";
import { appendPage, mergeRefresh, type Row } from "./list-state";
import { useMailSignals } from "./use-mail-events";
import { listApiUrl, listKey, type ListState, type MailScope } from "./url-state";

export type ListData = {
  key: string;
  items: Row[];
  nextCursor: string | null;
  status: "ok" | "loading" | "error";
  /** New conversations waiting behind the «N nuove» pill. */
  held: number;
  loadingMore: boolean;
};

const REFRESH_DELAY_MS = 400;
const SCROLLED_PX = 40;
async function fetchPage(url: string, signal?: AbortSignal): Promise<MessagePage> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`list ${res.status}`);
  return (await res.json()) as MessagePage;
}

const ready = (key: string, page: MessagePage): ListData => ({
  key,
  items: page.items,
  nextCursor: page.nextCursor,
  status: "ok",
  held: 0,
  loadingMore: false,
});

/**
 * The rows of the list being shown: first page from the server, then paging, live refresh and
 * optimistic changes. `scrollRef` is the scrolling element: while it is scrolled, new arrivals wait.
 */
export function useMailList(
  scope: MailScope,
  state: ListState,
  initial: { key: string; page: MessagePage },
  scrollRef: RefObject<HTMLElement | null>,
) {
  const t = useT(mailClient);
  const key = listKey(scope, state);
  const [data, setData] = useState<ListData>(() => ready(initial.key, initial.page));
  const [attempt, setAttempt] = useState(0);
  const dataRef = useRef(data);
  const keyRef = useRef(key);
  const args = useRef({ scope, state });
  /** Bumped by every optimistic change: an answer asked before it is stale. */
  const version = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const again = useRef<(apply: boolean) => void>(() => {});
  useEffect(() => {
    dataRef.current = data;
    keyRef.current = key;
    args.current = { scope, state };
  });

  const loaded = data.key === key;

  useEffect(() => {
    if (dataRef.current.key === key && dataRef.current.status === "ok") return;
    const abort = new AbortController();
    scrollRef.current?.scrollTo({ top: 0 });
    fetchPage(listApiUrl(args.current.scope, args.current.state), abort.signal).then(
      (page) => setData(ready(key, page)),
      () => {
        if (!abort.signal.aborted) setData({ ...ready(key, { items: [], nextCursor: null }), status: "error" });
      },
    );
    return () => abort.abort();
  }, [key, attempt, scrollRef]);

  const refresh = useCallback(
    async (apply = false) => {
      const current = dataRef.current;
      const asked = keyRef.current;
      if (current.key !== asked || current.status !== "ok") return;
      const mine = version.current;
      let page: MessagePage;
      try {
        const limit = Math.min(Math.max(current.items.length, 50), 100);
        page = await fetchPage(listApiUrl(args.current.scope, args.current.state, { limit }));
      } catch {
        return; // the next event or poll tries again
      }
      if (keyRef.current !== asked) return;
      if (version.current !== mine) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => again.current(apply), REFRESH_DELAY_MS);
        return;
      }
      const holdNew = !apply && (scrollRef.current?.scrollTop ?? 0) > SCROLLED_PX;
      setData((d) => {
        if (d.key !== asked) return d;
        const merged = mergeRefresh(d, page, args.current.state.sort, { holdNew });
        return { ...d, items: merged.items, nextCursor: merged.nextCursor, held: merged.held };
      });
    },
    [scrollRef],
  );

  useEffect(() => {
    again.current = (apply) => void refresh(apply);
  }, [refresh]);

  const scheduleRefresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void refresh(), REFRESH_DELAY_MS);
  }, [refresh]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useMailSignals((signal) => {
    if (signal.type === "event" && (signal.event.type === "account:sync" || signal.event.type === "folder:counts")) return;
    scheduleRefresh();
  });

  const loadingMore = useRef(false);
  const loadMore = useCallback(async () => {
    const current = dataRef.current;
    if (loadingMore.current || current.key !== keyRef.current || !current.nextCursor) return;
    loadingMore.current = true;
    setData((d) => ({ ...d, loadingMore: true }));
    try {
      const page = await fetchPage(listApiUrl(args.current.scope, args.current.state, { cursor: current.nextCursor }));
      setData((d) =>
        d.key === current.key ? { ...d, items: appendPage(d.items, page.items), nextCursor: page.nextCursor } : d,
      );
    } catch {
      // the button «Carica altre» stays there to try again
    } finally {
      loadingMore.current = false;
      setData((d) => ({ ...d, loadingMore: false }));
    }
  }, []);

  /** Applies a change at once; the returned function puts the rows back. */
  const mutate = useCallback((change: (items: Row[]) => Row[]) => {
    version.current++;
    const before = dataRef.current;
    const next = { ...before, items: change(before.items) };
    dataRef.current = next;
    setData(next);
    return () => {
      version.current++;
      if (dataRef.current.key !== before.key) return;
      dataRef.current = before;
      setData(before);
    };
  }, []);

  const showHeld = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    void refresh(true);
  }, [refresh, scrollRef]);

  const retry = useCallback(() => {
    setData((d) => ({ ...d, status: "loading" }));
    setAttempt((n) => n + 1);
  }, []);

  return {
    ...data,
    // while another list is on its way the old rows are not shown
    items: loaded ? data.items : [],
    nextCursor: loaded ? data.nextCursor : null,
    status: loaded ? data.status : ("loading" as const),
    held: loaded ? data.held : 0,
    error: t("errors.loadList"),
    loadMore,
    mutate,
    refresh: scheduleRefresh,
    showHeld,
    retry,
  };
}

export type MailList = ReturnType<typeof useMailList>;
