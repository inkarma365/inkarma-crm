"use client";

import { Copy, ExternalLink, Mail, RefreshCw, Unlink } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { retriageAction, updateTicketAction, type TicketPatchInput } from "@/app/(app)/assistenza/actions";
import { CustomerPicker } from "@/components/intake/customer-picker";
import { useLocale, useT } from "@/i18n/client";
import { INTL_TAG } from "@/i18n/locales";
import labels from "@/i18n/messages/labels";
import ticketsSide from "@/i18n/messages/tickets-side";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CustomerOption } from "@/domain/intake";
import { type TicketSentiment, type TicketStatus } from "@/domain/tickets/types";
import { cn } from "@/lib/utils";
import { slaText, slaTone } from "./format";

export type SideData = {
  code: string;
  requester: { name: string; email: string; phone: string | null; company: string | null };
  customer: { id: string; name: string } | null;
  customerMatch: string | null;
  job: { id: string; code: string; title: string } | null;
  customerJobs: { id: string; code: string; title: string }[];
  domain: string | null;
  sla: { state: string; kind: string | null; remainingMs: number | null };
  slaDue: number | null;
  ai: { summary: string | null; sentiment: TicketSentiment | null; missingInfo: string[]; missingInfoShown?: string[]; reason: string | null; status: string; blocking: boolean } | null;
  others: { code: string; subject: string; status: TicketStatus }[];
  similar: { code: string; subject: string; status: TicketStatus }[];
  csat: { rating: number; comment: string | null } | null;
  mailMessageId: string | null;
  portalUrl: string;
  /** Hidden while the ticket cannot be worked on (spam, merged). */
  editable: boolean;
};

const NONE = "__nessuno";

/** The side of the ticket: who asks, customer and project, deadlines, the assistant's reading, related requests. */
export function SidePanel({ data }: { data: SideData }) {
  const t = useT(ticketsSide);
  const tl = useT(labels);
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [pick, setPick] = useState(false);
  const [chosen, setChosen] = useState<CustomerOption | null>(null);
  const [domain, setDomain] = useState(data.domain ?? "");
  const domainId = useId();

  const save = (patch: TicketPatchInput, done?: string) =>
    start(async () => {
      const r = await updateTicketAction(data.code, patch);
      if (!r.ok) {
        toast.error(r.error);
        setDomain(data.domain ?? "");
        return;
      }
      if (done) toast.success(done);
      setPick(false);
      router.refresh();
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.portalUrl);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };
  const ask = () => {
    if (!data.ai?.missingInfo.length) return;
    const text = `Per poterla aiutare ci servirebbero alcune informazioni:\n${data.ai.missingInfo.map((q) => `- ${q}`).join("\n")}`;
    window.dispatchEvent(new CustomEvent("assistenza:inserisci", { detail: text }));
  };

  return (
    <aside aria-label={t("aria")} className="space-y-5 text-sm">
      <Block title={t("blocks.requester")}>
        <p className="font-medium">{data.requester.name}</p>
        <p className="break-all text-muted-foreground">{data.requester.email}</p>
        {data.requester.phone && <p className="text-muted-foreground">{data.requester.phone}</p>}
        {data.requester.company && <p className="text-muted-foreground">{data.requester.company}</p>}
      </Block>

      <Block title={t("blocks.customer")}>
        {data.customer ? (
          <div className="flex items-center justify-between gap-2">
            <Link href={`/clienti/${data.customer.id}`} className="font-medium underline-offset-4 hover:underline">
              {data.customer.name}
            </Link>
            {data.editable && (
              <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("customer.unlink")} disabled={pending} onClick={() => save({ customerId: null, jobId: null }, t("customer.unlinked"))}>
                <Unlink aria-hidden />
              </Button>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">{t("customer.none")}</p>
        )}
        {data.customerMatch && <p className="text-xs text-muted-foreground">{data.customerMatch === "staff" ? t("customer.matchStaff") : t("customer.matchAuto")}</p>}
        {data.editable && (
          <Button variant="outline" size="sm" className="mt-2 h-11 md:h-8" onClick={() => setPick(true)}>
            {data.customer ? t("customer.change") : t("customer.connect")}
          </Button>
        )}
      </Block>

      {data.customer && (
        <Block title={t("blocks.project")}>
          <Select value={data.job?.id ?? NONE} disabled={!data.editable || pending} onValueChange={(v) => save({ jobId: v === NONE ? null : v })}>
            <SelectTrigger className="h-11 w-full md:h-8" aria-label={t("project.aria")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("project.none")}</SelectItem>
              {data.customerJobs.map((j) => (
                <SelectItem key={j.id} value={j.id}>{j.code} · {j.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {data.job && (
            <Link href={`/progetti/${data.job.id}`} className="mt-1 inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline">
              {t("project.open")} <ExternalLink aria-hidden className="size-3" />
            </Link>
          )}
        </Block>
      )}

      <Block title={t("blocks.domain")}>
        <Label htmlFor={domainId} className="sr-only">{t("blocks.domainLabel")}</Label>
        <Input
          id={domainId}
          value={domain}
          disabled={!data.editable || pending}
          placeholder={t("domainPlaceholder")}
          onChange={(e) => setDomain(e.target.value)}
          onBlur={() => domain.trim() !== (data.domain ?? "") && save({ domain: domain.trim() })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-11 md:h-8"
        />
      </Block>

      {data.sla.kind && (
        <Block title={t("blocks.deadline")}>
          <p className={cn(slaTone(data.sla.state))}>{slaText(data.sla, locale)}</p>
          {data.slaDue && (
            <p className="text-xs text-muted-foreground">
              {t("deadlineUntil", { when: new Date(data.slaDue).toLocaleString(INTL_TAG[locale], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" }) })}
            </p>
          )}
        </Block>
      )}

      {data.ai && (
        <Block title={t("blocks.assistant")}>
          {data.ai.summary && <p>{data.ai.summary}</p>}
          {data.ai.sentiment && <p className="text-xs text-muted-foreground">{t("assistantTone", { tone: tl(`tickets.sentiment.${data.ai.sentiment}`) })}</p>}
          {data.ai.blocking && <p className="text-xs font-medium text-destructive">{t("blocking")}</p>}
          {data.ai.reason && <p className="text-xs text-muted-foreground">{data.ai.reason}</p>}
          {data.ai.missingInfo.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-medium">{t("missing")}</p>
              <ul className="ml-4 list-disc text-xs text-muted-foreground">
                {(data.ai.missingInfoShown ?? data.ai.missingInfo).map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
              {data.editable && (
                <Button variant="outline" size="sm" className="mt-2 h-11 md:h-8" onClick={ask}>
                  {t("askCustomer")}
                </Button>
              )}
            </div>
          )}
        </Block>
      )}
      {data.editable && (
        <Button
          variant="ghost"
          size="sm"
          className="h-11 md:h-8"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await retriageAction(data.code);
              if (r.ok) {
                toast.success(t("retriaged"));
                router.refresh();
              } else toast.error(r.error);
            })
          }
        >
          <RefreshCw aria-hidden /> {t("retriage")}
        </Button>
      )}

      {data.csat && (
        <Block title={t("blocks.csat")}>
          <p>{t("csatScore", { rating: data.csat.rating })}</p>
          {data.csat.comment && <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{data.csat.comment}</p>}
        </Block>
      )}

      <RelatedList title={t("blocks.others")} items={data.others} />
      <RelatedList title={t("blocks.similar")} items={data.similar} />

      <div className="flex flex-wrap gap-2">
        {data.mailMessageId && (
          <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
            <Link href={`/posta?m=${encodeURIComponent(data.mailMessageId)}`}>
              <Mail aria-hidden /> {t("openMail")}
            </Link>
          </Button>
        )}
        {data.portalUrl && (
          <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={copy}>
            <Copy aria-hidden /> {t("copyLink")}
          </Button>
        )}
      </div>

      <Dialog open={pick} onOpenChange={setPick}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{data.customer ? t("customer.change") : t("customer.connect")}</DialogTitle>
            <DialogDescription>{t("customer.pickNote")}</DialogDescription>
          </DialogHeader>
          <CustomerPicker value={chosen} onChange={setChosen} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPick(false)}>{t("cancel")}</Button>
            <Button disabled={!chosen || pending} onClick={() => chosen && save({ customerId: chosen.id, jobId: data.job && data.customer?.id === chosen.id ? data.job.id : null }, t("customer.linked"))}>
              {t("customer.connectAction")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function RelatedList({ title, items }: { title: string; items: { code: string; subject: string; status: TicketStatus }[] }) {
  const tl = useT(labels);
  if (items.length === 0) return null;
  return (
    <Block title={title}>
      <ul className="space-y-1">
        {items.map((t) => (
          <li key={t.code}>
            <Link href={`/assistenza/${t.code}`} className="flex min-h-11 flex-col justify-center rounded-md px-1 hover:bg-muted md:min-h-0">
              <span className="truncate">
                <span className="font-mono text-xs text-muted-foreground">{t.code}</span> {t.subject}
              </span>
              <span className="text-xs text-muted-foreground">{tl(`tickets.status.${t.status}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Block>
  );
}
