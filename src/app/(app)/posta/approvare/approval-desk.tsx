"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, MailCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { listQueueAction, loadDraftAction } from "@/app/(app)/posta/compose-actions";
import { deskCommand, mergeQueue, nextAfterRemoval, step } from "@/components/mail/compose/desk-logic";
import { APPROVE_AFTER_MS, DraftEditor, type DraftEditorHandle } from "@/components/mail/compose/draft-editor";
import { pendingFlush, type DraftSession, type SessionEvent } from "@/components/mail/compose/session";
import type { ComposeContext, DraftView } from "@/components/mail/compose/types";
import { createDraftSession } from "@/components/mail/compose/use-draft-session";
import { Stamp } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale, useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import mailDesk from "@/i18n/messages/mail-desk";
import { tFor } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import { OriginalCard } from "./original-card";
import { PendingSend } from "./pending-send";

const REFRESH_MS = 30_000;
/** Time to see the stamp before the next draft comes up. */
const STAMP_MS = 900;
const SESSION_EVENT = "session";

const FIELDS = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='combobox']";
const OVERLAYS =
  "[data-slot='dialog-content'], [data-slot='alert-dialog-content'], [data-slot='sheet-content'], [data-slot='dropdown-menu-content'], [data-slot='popover-content'], [data-slot='select-content']";

const chip =
  "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8";

export function ApprovalDesk({
  context,
  drafts,
  first,
  now,
}: {
  context: ComposeContext;
  drafts: DraftView[];
  first: DraftView | null;
  now: number;
}) {
  const t = useT(mailDesk);
  const locale = useLocale();
  const [events] = useState(() => new EventTarget());
  const makeSession = useCallback(
    (draft: DraftView, serverNow: number) =>
      createDraftSession({
        draft,
        now: serverNow,
        locale,
        onEvent: (event) => events.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: { event, id: draft.id } })),
      }),
    [events, locale],
  );

  const [queue, setQueue] = useState(drafts);
  const [currentId, setCurrentId] = useState(first?.id ?? null);
  const [filter, setFilter] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ReadonlyMap<string, DraftSession>>(
    () => new Map(first ? [[first.id, makeSession(first, now)]] : []),
  );
  const [pending, setPending] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const editor = useRef<DraftEditorHandle>(null);
  /** Drafts kept on the desk although the server no longer lists them as waiting. */
  const sticky = useRef(new Set<string>());

  const visible = filter ? queue.filter((d) => d.accountId === filter) : queue;
  const current = visible.find((d) => d.id === currentId) ?? visible[0] ?? null;
  const session = current ? sessions.get(current.id) : undefined;
  const ids = visible.map((d) => d.id);
  const position = current ? ids.indexOf(current.id) + 1 : 0;

  // what the events and keys need, as of the last render
  const latest = useRef({ ids, current: current?.id ?? null, sessions, queue, pending });
  useEffect(() => {
    latest.current = { ids, current: current?.id ?? null, sessions, queue, pending };
  });
  /** When the current draft appeared: after an approval the next one must be read, not approved by a held key. */
  const shownAt = useRef(0);
  const currentDraftId = current?.id ?? null;
  useEffect(() => {
    shownAt.current = Date.now();
  }, [currentDraftId]);

  const leave = useCallback((id: string) => {
    const { ids: shown, current: on } = latest.current;
    sticky.current.delete(id);
    if (on === id) setCurrentId(nextAfterRemoval(shown, id));
    setQueue((q) => q.filter((d) => d.id !== id));
  }, []);

  const reopen = useCallback((id: string) => {
    const draft = latest.current.sessions.get(id)?.getSnapshot().draft;
    if (!draft) return;
    sticky.current.add(id);
    setPending((p) => p.filter((x) => x !== id));
    setQueue((q) => (q.some((d) => d.id === id) ? q : [draft, ...q]));
    setFilter((f) => (f && f !== draft.accountId ? null : f));
    setCurrentId(id);
  }, []);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const onSession = (e: Event) => {
      const { event, id } = (e as CustomEvent<{ event: SessionEvent; id: string }>).detail;
      if (event === "discarded") return leave(id);
      if (event === "cancelled" && latest.current.pending.includes(id)) return reopen(id);
      if (event !== "approved") return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        // «Annulla» may have been faster than the stamp
        const status = latest.current.sessions.get(id)?.getSnapshot().draft?.status;
        if (status === "bozza" || status === "da_approvare") return;
        leave(id);
        setPending((p) => (p.includes(id) ? p : [...p, id]));
      }, STAMP_MS);
      timers.add(timer);
    };
    events.addEventListener(SESSION_EVENT, onSession);
    return () => {
      events.removeEventListener(SESSION_EVENT, onSession);
      timers.forEach(clearTimeout);
    };
  }, [events, leave, reopen]);

  // the draft on screen: load it in full, or read it again if it changed meanwhile
  const wantedId = current?.id;
  const wantedVersion = current?.version;
  useEffect(() => {
    if (!wantedId) return;
    window.history.replaceState(null, "", `/posta/approvare?bozza=${encodeURIComponent(wantedId)}`);
    const cached = latest.current.sessions.get(wantedId) ?? sessions.get(wantedId);
    if (cached) {
      const state = cached.getSnapshot();
      if (!state.dirty && state.draft && wantedVersion! > state.draft.version) void cached.refresh();
      return;
    }
    let stale = false;
    void (async () => {
      await pendingFlush(wantedId);
      const reply = await loadDraftAction(wantedId).catch(() => null);
      if (stale) return;
      if (!reply?.ok) return setLoadError(reply?.error ?? tFor(mailCompose, locale)("errors.offline"));
      setLoadError(null);
      setSessions((m) => new Map(m).set(wantedId, makeSession(reply.draft, reply.now)));
    })();
    return () => {
      stale = true;
    };
    // `sessions` is read once per draft: adding one must not run this again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedId, wantedVersion, attempt, makeSession, locale]);

  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const reply = await listQueueAction().catch(() => null);
      if (!reply?.ok) return;
      const { current: on, pending: sending } = latest.current;
      const keep = new Set(sticky.current);
      if (on) keep.add(on);
      setQueue((q) =>
        mergeQueue(
          q,
          reply.drafts.filter((d) => !sending.includes(d.id)),
          keep,
        ),
      );
    };
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    const command = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      return deskCommand({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        typing: !!target?.closest(FIELDS),
        overlay: !!document.querySelector(OVERLAYS),
      });
    };
    const run = (e: KeyboardEvent) => {
      const what = command(e);
      if (!what) return;
      e.preventDefault();
      if (what === "approve" && (e.repeat || Date.now() - shownAt.current < APPROVE_AFTER_MS)) return;
      const { ids: shown, current: on } = latest.current;
      if (what === "next") setCurrentId(step(shown, on, 1));
      else if (what === "previous") setCurrentId(step(shown, on, -1));
      else if (what === "edit") editor.current?.edit();
      else if (what === "rewrite") editor.current?.rewrite();
      else if (what === "discard") editor.current?.discard();
      else editor.current?.approve();
    };
    // letters: before the mail client's own shortcuts; Ctrl+Enter: after the letter and the assistant
    // panel have had it (they know whether it means «approva» or «scrivi»)
    const early = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && e.key !== "Enter") run(e);
    };
    const late = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && e.key === "Enter") run(e);
    };
    window.addEventListener("keydown", early, true);
    window.addEventListener("keydown", late);
    return () => {
      window.removeEventListener("keydown", early, true);
      window.removeEventListener("keydown", late);
    };
  }, []);

  const accounts = context.accounts.filter((a) => queue.some((d) => d.accountId === a.id) || a.id === filter);
  const total = queue.length;

  return (
    <div className="h-full overflow-y-auto p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:p-6 md:pb-8">
      <div className="mx-auto grid max-w-7xl gap-4">
        <header className="grid gap-2">
          <Link
            href="/posta"
            className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-6"
          >
            <ArrowLeft aria-hidden className="size-4" />
            {t("mail")}
          </Link>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-xl font-semibold">
              {total === 0 ? t("desk.titleEmpty") : t.plural("desk.title", total)}
            </h1>
            {accounts.length > 1 && (
              <div role="group" aria-label={t("desk.filterAria")} className="flex flex-wrap gap-1.5">
                {[null, ...accounts].map((a) => (
                  <button
                    key={a?.id ?? "tutte"}
                    type="button"
                    aria-pressed={filter === (a?.id ?? null)}
                    onClick={() => setFilter(a?.id ?? null)}
                    className={cn(chip, filter === (a?.id ?? null) ? "border-foreground/40 bg-muted font-medium" : "text-muted-foreground hover:bg-muted")}
                  >
                    {a ? (
                      <>
                        <Stamp color={a.color} monogram={a.monogram} name={a.name} size="sm" decorative />
                        {a.name}
                      </>
                    ) : (
                      t("desk.all")
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          {current && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11 md:size-8"
                aria-label={t("desk.previous")}
                disabled={position <= 1}
                onClick={() => setCurrentId(step(ids, current.id, -1))}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <span aria-live="polite" className="tabular-nums">
                {t("desk.position", { position, total: visible.length })}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11 md:size-8"
                aria-label={t("desk.next")}
                disabled={position >= visible.length}
                onClick={() => setCurrentId(step(ids, current.id, 1))}
              >
                <ChevronRight aria-hidden />
              </Button>
              <span className="hidden lg:inline">
                <kbd>j</kbd> / <kbd>k</kbd> {t("desk.hintScroll")} · <kbd>e</kbd> {t("desk.hintEdit")} · <kbd>r</kbd> {t("desk.hintRewrite")} ·{" "}
                <kbd>{t("desk.keyDelete")}</kbd> {t("desk.hintDiscard")} · <kbd>Ctrl ↵</kbd> {t("desk.hintApprove")}
              </span>
            </div>
          )}
        </header>

        {pending.length > 0 && (
          <ul aria-label={t("desk.pendingAria")} className="grid gap-2">
            {pending.map((id) => {
              const sending = sessions.get(id);
              return sending ? (
                <PendingSendItem key={id} id={id} session={sending} reopen={reopen} remove={setPending} />
              ) : null;
            })}
          </ul>
        )}

        {!current ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MailCheck aria-hidden />
              </EmptyMedia>
              <EmptyTitle>{t("desk.emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("desk.emptyDescription")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid items-start gap-[22px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            <div className="min-w-0">
              <details key={current.id} className="rounded-xl border bg-card lg:hidden">
                <summary className="flex min-h-11 cursor-pointer items-center rounded-xl px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="truncate">
                    {current.original
                      ? t("desk.receivedFrom", { name: current.original.fromName || current.original.fromAddress })
                      : t("desk.received")}
                  </span>
                </summary>
                <div className="border-t p-4">
                  <OriginalCard draft={session?.getSnapshot().draft ?? current} />
                </div>
              </details>
              <div className="hidden rounded-xl border bg-card p-5 lg:block">
                <OriginalCard key={current.id} draft={session?.getSnapshot().draft ?? current} />
              </div>
            </div>
            <div className="min-w-0">
              {session ? (
                <DraftEditor key={current.id} ref={editor} session={session} context={context} fallbackHref="/posta" />
              ) : loadError ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[14px] border bg-card p-4 text-sm">
                  <span className="min-w-0 flex-1">{t("desk.loadFailed", { error: loadError })}</span>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 md:h-8"
                    onClick={() => {
                      setLoadError(null);
                      setAttempt((n) => n + 1);
                    }}
                  >
                    {t("desk.retry")}
                  </Button>
                </div>
              ) : (
                <div aria-busy="true" className="grid gap-3 rounded-[14px] border bg-card p-4">
                  <span className="sr-only">{t("desk.loadingDraft")}</span>
                  <Skeleton className="h-4 w-44" />
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-48 w-full" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Stable callbacks per item, so the «sent» timer is not restarted by every render of the desk. */
function PendingSendItem({
  id,
  session,
  reopen,
  remove,
}: {
  id: string;
  session: DraftSession;
  reopen: (id: string) => void;
  remove: (update: (ids: string[]) => string[]) => void;
}) {
  const onReopen = useCallback(() => reopen(id), [id, reopen]);
  const onDone = useCallback(() => remove((p) => p.filter((x) => x !== id)), [id, remove]);
  return <PendingSend session={session} onReopen={onReopen} onDone={onDone} />;
}
