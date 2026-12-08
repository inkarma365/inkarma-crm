import { Check, Eye, Mail, MailWarning, MailX, MessageCircle, StickyNote } from "lucide-react";
import { getFormat, getT } from "@/i18n/server";
import jobsDetail from "@/i18n/messages/jobs-detail";
import labels from "@/i18n/messages/labels";
import type { TimelineItem } from "@/server/job-page";
import type { EmailStatus } from "@/server/status";
import { StatusDot } from "./status-badge";
import { WhatsAppButton } from "./whatsapp-button";

type Translate = Awaited<ReturnType<typeof getT<typeof jobsDetail.it>>>;
type Labels = Awaited<ReturnType<typeof getT<typeof labels.it>>>;
type Format = Awaited<ReturnType<typeof getFormat>>;

const EMAIL: Record<EmailStatus, { key: "sent" | "noEmail" | "disabled" | "error"; icon: typeof Mail; className: string }> = {
  inviata: { key: "sent", icon: Mail, className: "text-muted-foreground" },
  non_inviata_no_email: { key: "noEmail", icon: MailX, className: "text-muted-foreground" },
  disattivata: { key: "disabled", icon: MailX, className: "text-muted-foreground" },
  errore: { key: "error", icon: MailWarning, className: "text-destructive" },
};

/** Notes and status changes, newest first. */
export async function Timeline({ items }: { items: TimelineItem[] }) {
  const t = await getT(jobsDetail);
  const tl = await getT(labels);
  const format = await getFormat();
  return (
    <ol aria-label={t("timeline.aria")} className="relative space-y-5 before:absolute before:top-2 before:bottom-2 before:left-[7px] before:w-px before:bg-border">
      {items.map((it) =>
        it.kind === "quote_open" ? (
          <li key={it.id} className="relative pl-7" data-testid="timeline-quote-open">
            <span className="absolute top-0.5 left-0 flex size-4 items-center justify-center rounded-full bg-background text-emerald-700 dark:text-emerald-400">
              <Eye className="size-3.5" aria-hidden />
            </span>
            <p className="text-sm">{t("timeline.opened", { version: it.version })}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{format.dateTime(it.at)}</p>
          </li>
        ) : it.kind === "note" ? (
          <li key={it.id} className="relative pl-7">
            <span className="absolute top-0.5 left-0 flex size-4 items-center justify-center rounded-full bg-background text-muted-foreground">
              <StickyNote className="size-3.5" aria-hidden />
            </span>
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{it.author}</span> · {format.dateTime(it.at)}
            </p>
            <p className="mt-1 rounded-lg bg-muted/60 px-3 py-2 text-sm break-words whitespace-pre-wrap">{it.body}</p>
          </li>
        ) : (
          <StatusItem key={it.id} it={it} t={t} tl={tl} format={format} />
        ),
      )}
    </ol>
  );
}

function StatusItem({ it, t, tl, format }: { it: Extract<TimelineItem, { kind: "status" }>; t: Translate; tl: Labels; format: Format }) {
  const mail = EMAIL[it.emailStatus];
  const MailIcon = mail.icon;
  return (
    <li className="relative pl-7">
      <span className="absolute top-1 left-0 flex size-4 items-center justify-center rounded-full bg-background">
        <StatusDot status={it.to} className="size-2.5" />
      </span>
      <p className="text-sm">
        {it.from && it.from === it.to && it.to === "proposta_inviata" ? (
          <>
            <span className="font-medium">{t("timeline.proposalUpdated")}</span>
            {it.quoteVersion && <span className="text-muted-foreground">{t("timeline.version", { version: it.quoteVersion })}</span>}
          </>
        ) : it.from ? (
          <>
            {t("timeline.statusTo")} <span className="font-medium">{tl(`status.${it.to}`)}</span>
            <span className="text-muted-foreground">{t("timeline.statusFrom", { from: tl(`status.${it.from}`) })}</span>
            {it.quoteVersion && it.quoteVersion > 1 && (
              <span className="text-muted-foreground">{t("timeline.version", { version: it.quoteVersion })}</span>
            )}
          </>
        ) : (
          <>
            {t("timeline.created")}<span className="font-medium">{tl(`status.${it.to}`)}</span>
          </>
        )}
      </p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          {it.by && <span className="font-medium text-foreground">{it.by}</span>}
          {it.by && " · "}
          {format.dateTime(it.at)}
        </span>
        {it.from && (
          <span className={`inline-flex items-center gap-1 ${mail.className}`}>
            <MailIcon className="size-3.5" aria-hidden />
            {t(`timeline.mail.${mail.key}`)}
          </span>
        )}
        {it.whatsappClickedAt && (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <MessageCircle className="size-3.5" aria-hidden />
            {t("timeline.whatsappOpened", { at: format.dateTime(it.whatsappClickedAt) })}
            <Check className="size-3.5" aria-hidden />
          </span>
        )}
      </p>
      {it.whatsappUrl !== undefined && (
        <div className="mt-2">
          <WhatsAppButton url={it.whatsappUrl} eventId={it.id} size="sm" showReason />
        </div>
      )}
    </li>
  );
}
