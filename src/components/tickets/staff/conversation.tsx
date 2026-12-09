"use client";

import { ChevronDown, Download, Paperclip, StickyNote } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { cancelReplyAction, retryReplyAction } from "@/app/(app)/assistenza/actions";
import { Button } from "@/components/ui/button";
import { linkify } from "@/domain/tickets/text";
import type { TicketEventType, TicketMessageKind, TicketUpload } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/i18n/client";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import ticketsConversation from "@/i18n/messages/tickets-conversation";
import { describeEvent, eventActor, formatBytes, isRasterImage, uploadHref } from "./format";

export type ConvMessage = {
  id: string;
  kind: TicketMessageKind;
  source: "web" | "email" | "crm";
  authorName: string;
  body: string;
  createdAt: number;
  attachments: TicketUpload[];
  foreignSender: boolean;
  reply: { draftId: string; status: "programmata" | "in_invio" | "inviata" | "errore"; sendAt: number | null; sentAt: number | null; error: string | null } | null;
};

export type ConvEvent = {
  id: string;
  type: TicketEventType;
  actor: string;
  userName: string | null;
  data: Record<string, string | number | null | undefined>;
  createdAt: number;
};

const when = (ms: number, locale: Locale) =>
  new Date(ms).toLocaleString(INTL_TAG[locale], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

/** Customer text as text: plain, with http(s) links made clickable, never as HTML. */
function RichText({ text }: { text: string }) {
  return (
    <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
      {linkify(text).map((t, i) =>
        "href" in t ? (
          <a key={i} href={t.href} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
            {t.text}
          </a>
        ) : (
          <span key={i}>{t.text}</span>
        ),
      )}
    </p>
  );
}

function Files({ ticketId, files }: { ticketId: string; files: TicketUpload[] }) {
  const t = useT(ticketsConversation);
  if (files.length === 0) return null;
  return (
    <ul aria-label={t("attachments")} className="mt-2 flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id}>
          <a
            href={uploadHref(ticketId, f.id, isRasterImage(f.mime))}
            target={isRasterImage(f.mime) ? "_blank" : undefined}
            rel="noopener noreferrer"
            download={isRasterImage(f.mime) ? undefined : f.filename}
            className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-xs hover:bg-muted md:min-h-8"
          >
            {isRasterImage(f.mime) ? <Paperclip aria-hidden className="size-3.5 shrink-0" /> : <Download aria-hidden className="size-3.5 shrink-0" />}
            <span className="truncate">{f.filename}</span>
            <span className="shrink-0 text-muted-foreground">{formatBytes(f.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** «Invio tra N s — Annulla» while the Posta's undo window runs; then «Inviata», or the error with «Riprova». */
function ReplyStatus({ ticket, reply, now }: { ticket: string; reply: NonNullable<ConvMessage["reply"]>; now: number }) {
  const router = useRouter();
  const t = useT(ticketsConversation);
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil(((reply.sendAt ?? 0) - now) / 1000)));
  useEffect(() => {
    if (reply.status !== "programmata" || !reply.sendAt) return;
    const at = reply.sendAt;
    const tick = () => {
      const s = Math.max(0, Math.ceil((at - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) router.refresh();
    };
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [reply.status, reply.sendAt, router]);

  const act = (fn: typeof cancelReplyAction, ok: string) =>
    start(async () => {
      const r = await fn(ticket, reply.draftId);
      if (r.ok) toast.success(ok);
      else toast.error(r.error);
      router.refresh();
    });

  if (reply.status === "programmata")
    return (
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
        {left > 0 ? t("reply.sendingIn", { seconds: left }) : t("reply.sending")}
        <Button variant="outline" size="sm" disabled={pending || left === 0} onClick={() => act(cancelReplyAction, t("reply.cancelled"))}>
          {t("reply.cancel")}
        </Button>
      </p>
    );
  if (reply.status === "in_invio") return <p className="mt-2 text-xs text-muted-foreground">{t("reply.sending")}</p>;
  if (reply.status === "errore")
    return (
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">
        {reply.error ? t("reply.failedWith", { error: reply.error }) : t("reply.failed")}
        <Button variant="outline" size="sm" disabled={pending} onClick={() => act(retryReplyAction, t("reply.retried"))}>
          {t("reply.retry")}
        </Button>
      </p>
    );
  return <p className="mt-2 text-xs text-muted-foreground">{reply.sentAt ? t("reply.sentOn", { when: when(reply.sentAt, locale) }) : t("reply.sent")}</p>;
}

export function Conversation({
  ticketId,
  code,
  messages,
  events,
  users,
  now,
}: {
  ticketId: string;
  code: string;
  messages: ConvMessage[];
  events: ConvEvent[];
  users: Record<string, string>;
  now: number;
}) {
  const t = useT(ticketsConversation);
  const locale = useLocale();
  const [showEvents, setShowEvents] = useState(false);
  type Item = { at: number; message?: ConvMessage; event?: ConvEvent };
  const items: Item[] = [
    ...messages.map((message) => ({ at: message.createdAt, message })),
    ...(showEvents ? events.map((event) => ({ at: event.createdAt, event })) : []),
  ].sort((a, b) => a.at - b.at);

  return (
    <section aria-label={t("section")}>
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" aria-expanded={showEvents} onClick={() => setShowEvents((v) => !v)}>
          <ChevronDown aria-hidden className={cn("size-4 transition-transform", showEvents && "rotate-180")} />
          {showEvents ? t("history.hide") : t("history.show", { count: events.length })}
        </Button>
      </div>
      <ol className="space-y-3">
        {items.map((it) =>
          it.message ? (
            <li key={it.message.id}>
              <Message ticketId={ticketId} code={code} m={it.message} now={now} />
            </li>
          ) : (
            <li key={it.event!.id} className="px-1 text-xs text-muted-foreground">
              <time>{when(it.event!.createdAt, locale)}</time> · {eventActor(it.event!, locale)} · {describeEvent(it.event!, { users }, locale)}
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function Message({ ticketId, code, m, now }: { ticketId: string; code: string; m: ConvMessage; now: number }) {
  const t = useT(ticketsConversation);
  const locale = useLocale();
  const mine = m.kind === "staff";
  const note = m.kind === "nota";
  return (
    <article
      className={cn(
        "rounded-xl border px-4 py-3",
        note && "border-mail-important/40 bg-mail-important/10",
        mine && "ml-4 bg-muted/40 sm:ml-12",
        !mine && !note && "mr-4 sm:mr-12",
      )}
    >
      <header className="mb-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {note && <StickyNote aria-hidden className="size-3.5" />}
        <span className="font-medium text-foreground">{m.authorName}</span>
        <span>{note ? t("author.note") : mine ? t("author.reply") : m.source === "email" ? t("author.email") : t("author.portal")}</span>
        <time>{when(m.createdAt, locale)}</time>
        {m.foreignSender && <span className="font-medium text-foreground">{t("author.foreign")}</span>}
      </header>
      <RichText text={m.body} />
      <Files ticketId={ticketId} files={m.attachments} />
      {m.reply && <ReplyStatus ticket={code} reply={m.reply} now={now} />}
    </article>
  );
}
