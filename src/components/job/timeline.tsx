import { Check, Eye, Mail, MailWarning, MailX, MessageCircle, StickyNote } from "lucide-react";
import { STATUS_LABELS } from "@/domain/status";
import { formatDateTime } from "@/lib/format";
import type { TimelineItem } from "@/server/job-page";
import type { EmailStatus } from "@/server/status";
import { StatusDot } from "./status-badge";
import { WhatsAppButton } from "./whatsapp-button";

const EMAIL: Record<EmailStatus, { label: string; icon: typeof Mail; className: string }> = {
  inviata: { label: "Email inviata", icon: Mail, className: "text-muted-foreground" },
  non_inviata_no_email: { label: "Nessuna email del cliente", icon: MailX, className: "text-muted-foreground" },
  disattivata: { label: "Email non inviata", icon: MailX, className: "text-muted-foreground" },
  errore: { label: "Errore invio email", icon: MailWarning, className: "text-destructive" },
};

/** Notes and status changes, newest first. */
export function Timeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol aria-label="Cronologia" className="relative space-y-5 before:absolute before:top-2 before:bottom-2 before:left-[7px] before:w-px before:bg-border">
      {items.map((it) =>
        it.kind === "quote_open" ? (
          <li key={it.id} className="relative pl-7" data-testid="timeline-quote-open">
            <span className="absolute top-0.5 left-0 flex size-4 items-center justify-center rounded-full bg-background text-emerald-700 dark:text-emerald-400">
              <Eye className="size-3.5" aria-hidden />
            </span>
            <p className="text-sm">Il cliente ha aperto il preventivo v{it.version}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(it.at)}</p>
          </li>
        ) : it.kind === "note" ? (
          <li key={it.id} className="relative pl-7">
            <span className="absolute top-0.5 left-0 flex size-4 items-center justify-center rounded-full bg-background text-muted-foreground">
              <StickyNote className="size-3.5" aria-hidden />
            </span>
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{it.author}</span> · {formatDateTime(it.at)}
            </p>
            <p className="mt-1 rounded-lg bg-muted/60 px-3 py-2 text-sm break-words whitespace-pre-wrap">{it.body}</p>
          </li>
        ) : (
          <StatusItem key={it.id} it={it} />
        ),
      )}
    </ol>
  );
}

function StatusItem({ it }: { it: Extract<TimelineItem, { kind: "status" }> }) {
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
            <span className="font-medium">Proposta aggiornata</span>
            {it.quoteVersion && <span className="text-muted-foreground"> · versione {it.quoteVersion}</span>}
          </>
        ) : it.from ? (
          <>
            Stato: <span className="font-medium">{STATUS_LABELS[it.to]}</span>
            <span className="text-muted-foreground"> (da {STATUS_LABELS[it.from]})</span>
            {it.quoteVersion && it.quoteVersion > 1 && (
              <span className="text-muted-foreground"> · versione {it.quoteVersion}</span>
            )}
          </>
        ) : (
          <>
            Progetto creato · <span className="font-medium">{STATUS_LABELS[it.to]}</span>
          </>
        )}
      </p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          {it.by && <span className="font-medium text-foreground">{it.by}</span>}
          {it.by && " · "}
          {formatDateTime(it.at)}
        </span>
        {it.from && (
          <span className={`inline-flex items-center gap-1 ${mail.className}`}>
            <MailIcon className="size-3.5" aria-hidden />
            {mail.label}
          </span>
        )}
        {it.whatsappClickedAt && (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <MessageCircle className="size-3.5" aria-hidden />
            WhatsApp aperto {formatDateTime(it.whatsappClickedAt)}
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
