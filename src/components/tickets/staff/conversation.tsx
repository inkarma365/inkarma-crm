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

const when = (ms: number) =>
  new Date(ms).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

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
  if (files.length === 0) return null;
  return (
    <ul aria-label="Allegati" className="mt-2 flex flex-wrap gap-2">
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
        {left > 0 ? `Invio tra ${left} s` : "Invio in corso"}
        <Button variant="outline" size="sm" disabled={pending || left === 0} onClick={() => act(cancelReplyAction, "Invio annullato: la risposta è tornata tra le bozze")}>
          Annulla
        </Button>
      </p>
    );
  if (reply.status === "in_invio") return <p className="mt-2 text-xs text-muted-foreground">Invio in corso</p>;
  if (reply.status === "errore")
    return (
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">
        Invio non riuscito{reply.error ? `: ${reply.error}` : ""}
        <Button variant="outline" size="sm" disabled={pending} onClick={() => act(retryReplyAction, "Invio ripianificato")}>
          Riprova
        </Button>
      </p>
    );
  return <p className="mt-2 text-xs text-muted-foreground">Inviata{reply.sentAt ? ` il ${when(reply.sentAt)}` : ""}</p>;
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
  const [showEvents, setShowEvents] = useState(false);
  type Item = { at: number; message?: ConvMessage; event?: ConvEvent };
  const items: Item[] = [
    ...messages.map((message) => ({ at: message.createdAt, message })),
    ...(showEvents ? events.map((event) => ({ at: event.createdAt, event })) : []),
  ].sort((a, b) => a.at - b.at);

  return (
    <section aria-label="Conversazione">
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" aria-expanded={showEvents} onClick={() => setShowEvents((v) => !v)}>
          <ChevronDown aria-hidden className={cn("size-4 transition-transform", showEvents && "rotate-180")} />
          {showEvents ? "Nascondi cronologia" : `Mostra cronologia (${events.length})`}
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
              <time>{when(it.event!.createdAt)}</time> · {eventActor(it.event!)} · {describeEvent(it.event!, { users })}
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function Message({ ticketId, code, m, now }: { ticketId: string; code: string; m: ConvMessage; now: number }) {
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
        <span>{note ? "Nota interna" : mine ? "Risposta" : m.source === "email" ? "Email del cliente" : "Dal portale"}</span>
        <time>{when(m.createdAt)}</time>
        {m.foreignSender && <span className="font-medium text-foreground">Da un indirizzo diverso dal richiedente</span>}
      </header>
      <RichText text={m.body} />
      <Files ticketId={ticketId} files={m.attachments} />
      {m.reply && <ReplyStatus ticket={code} reply={m.reply} now={now} />}
    </article>
  );
}
