import { Paperclip } from "lucide-react";
import type { PortalMessage } from "@/server/tickets/public";
import { linkify } from "@/domain/tickets/text";
import { formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Customer text is always plain text; only `http(s)` links become anchors. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {linkify(text).map((tok, i) =>
        "href" in tok ? (
          <a key={i} href={tok.href} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline underline-offset-4">
            {tok.text}
          </a>
        ) : (
          <span key={i}>{tok.text}</span>
        ),
      )}
    </>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The conversation of the portal: the customer's and the staff's messages, oldest first. */
export function PortalConversation({ messages }: { messages: PortalMessage[] }) {
  if (messages.length === 0) return null;
  return (
    <section aria-labelledby="conversation-title" className="space-y-3">
      <h2 id="conversation-title" className="text-base font-semibold">
        Conversazione
      </h2>
      <ol className="space-y-3">
        {messages.map((m) => (
          <li
            key={m.id}
            className={cn(
              "rounded-xl border p-4 shadow-xs sm:p-5",
              m.from === "staff" ? "border-primary/25 bg-primary/5" : "bg-card",
            )}
            data-testid={`portal-message-${m.from}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-sm font-semibold">{m.author}</p>
              <p className="text-xs text-muted-foreground tabular-nums">{formatWhen(new Date(m.at))}</p>
            </div>
            <p className="mt-2 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">
              <RichText text={m.body} />
            </p>
            {m.attachments.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground" aria-label="Allegati">
                {m.attachments.map((a, i) => (
                  <li key={i} className="flex max-w-full items-center gap-1.5 rounded-md border bg-background px-2 py-1">
                    <Paperclip className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{a.name}</span>
                    <span className="shrink-0">({formatSize(a.size)})</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
