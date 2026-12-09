"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import type { CustomerContext } from "@/server/mail/customer-context";
import type { MailThread, ThreadMessage } from "@/server/mail/queries";
import { useMailSignals } from "./use-mail-events";

export type ThreadData = { thread: MailThread; customer: CustomerContext | null; customerAddress: string | null };

type State = {
  /** The conversations opened lately, by the message id asked for: going back is instant. */
  loaded: ReadonlyMap<string, ThreadData>;
  failed: { id: string; message: string } | null;
};

const REFRESH_DELAY_MS = 500;
const CACHE_SIZE = 20;

function remember(loaded: ReadonlyMap<string, ThreadData>, id: string, data: ThreadData): Map<string, ThreadData> {
  const next = new Map(loaded);
  next.delete(id);
  next.set(id, data);
  if (next.size > CACHE_SIZE) next.delete(next.keys().next().value!);
  return next;
}

/** The open conversation (`GET /api/posta/messaggi/<id>`), kept fresh by the live events. */
export function useThread(messageId: string | null) {
  const t = useT(mailClient);
  const [state, setState] = useState<State>({ loaded: new Map(), failed: null });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sequence = useRef(0);

  const data = messageId ? (state.loaded.get(messageId) ?? null) : null;
  // a failed refresh keeps what is on screen
  const error = !data && messageId && state.failed?.id === messageId ? state.failed.message : null;

  const current = useRef({ id: messageId, data });
  useEffect(() => {
    current.current = { id: messageId, data };
  });

  const load = useCallback(async (id: string, signal?: AbortSignal) => {
    const mine = ++sequence.current;
    let found: ThreadData | null = null;
    const loadError = t("errors.loadThread");
    let message = loadError;
    try {
      const res = await fetch(`/api/posta/messaggi/${encodeURIComponent(id)}`, { cache: "no-store", signal });
      const body = (await res.json()) as ThreadData & { error?: string };
      if (res.ok) found = body;
      // the routes answer with a plain sentence of their own (Italian for now)
      else message = body.error ?? loadError;
    } catch {
      if (signal?.aborted) return;
    }
    if (mine !== sequence.current) return;
    setState((s) => (found ? { loaded: remember(s.loaded, id, found), failed: null } : { ...s, failed: { id, message } }));
  }, [t]);

  useEffect(() => {
    if (!messageId) return;
    const abort = new AbortController();
    void load(messageId, abort.signal);
    return () => abort.abort();
  }, [messageId, load]);

  const reload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (current.current.id) void load(current.current.id);
    }, REFRESH_DELAY_MS);
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useMailSignals((signal) => {
    const thread = current.current.data?.thread;
    if (!thread) return;
    if (signal.type === "refresh") return reload();
    const { type, accountId, ids } = signal.event;
    if (accountId !== thread.account.id) return;
    // a new message of the account may be a new reply of this conversation
    if (type === "message:new" || type === "draft:update" || thread.messages.some((m) => ids?.includes(m.id))) reload();
  });

  /** Optimistic change of the messages on screen; the returned function undoes it. */
  const patch = useCallback((ids: readonly string[], change: Partial<ThreadMessage>) => {
    const { id, data: before } = current.current;
    if (!before || !id) return () => {};
    sequence.current++;
    const next: ThreadData = {
      ...before,
      thread: { ...before.thread, messages: before.thread.messages.map((m) => (ids.includes(m.id) ? { ...m, ...change } : m)) },
    };
    current.current = { id, data: next };
    setState((s) => ({ ...s, loaded: remember(s.loaded, id, next) }));
    return () => {
      if (current.current.id === id) current.current = { id, data: before };
      setState((s) => ({ ...s, loaded: remember(s.loaded, id, before) }));
    };
  }, []);

  return { data, error, reload, patch };
}

export type OpenThread = ReturnType<typeof useThread>;
