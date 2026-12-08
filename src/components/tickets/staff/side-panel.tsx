"use client";

import { Copy, ExternalLink, Mail, RefreshCw, Unlink } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { retriageAction, updateTicketAction, type TicketPatchInput } from "@/app/(app)/assistenza/actions";
import { CustomerPicker } from "@/components/intake/customer-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CustomerOption } from "@/domain/intake";
import { TICKET_SENTIMENT_LABELS, TICKET_STATUS_LABELS, type TicketSentiment, type TicketStatus } from "@/domain/tickets/types";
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
  ai: { summary: string | null; sentiment: TicketSentiment | null; missingInfo: string[]; reason: string | null; status: string; blocking: boolean } | null;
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
      toast.success("Link copiato");
    } catch {
      toast.error("Non sono riuscito a copiare: selezionalo a mano");
    }
  };
  const ask = () => {
    if (!data.ai?.missingInfo.length) return;
    const text = `Per poterla aiutare ci servirebbero alcune informazioni:\n${data.ai.missingInfo.map((q) => `- ${q}`).join("\n")}`;
    window.dispatchEvent(new CustomEvent("assistenza:inserisci", { detail: text }));
  };

  return (
    <aside aria-label="Dettagli della richiesta" className="space-y-5 text-sm">
      <Block title="Richiedente">
        <p className="font-medium">{data.requester.name}</p>
        <p className="break-all text-muted-foreground">{data.requester.email}</p>
        {data.requester.phone && <p className="text-muted-foreground">{data.requester.phone}</p>}
        {data.requester.company && <p className="text-muted-foreground">{data.requester.company}</p>}
      </Block>

      <Block title="Cliente">
        {data.customer ? (
          <div className="flex items-center justify-between gap-2">
            <Link href={`/clienti/${data.customer.id}`} className="font-medium underline-offset-4 hover:underline">
              {data.customer.name}
            </Link>
            {data.editable && (
              <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label="Scollega il cliente" disabled={pending} onClick={() => save({ customerId: null, jobId: null }, "Cliente scollegato")}>
                <Unlink aria-hidden />
              </Button>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">Nessun cliente collegato</p>
        )}
        {data.customerMatch && <p className="text-xs text-muted-foreground">Collegato {data.customerMatch === "staff" ? "da te" : "in automatico"}</p>}
        {data.editable && (
          <Button variant="outline" size="sm" className="mt-2 h-11 md:h-8" onClick={() => setPick(true)}>
            {data.customer ? "Cambia cliente" : "Collega un cliente"}
          </Button>
        )}
      </Block>

      {data.customer && (
        <Block title="Progetto">
          <Select value={data.job?.id ?? NONE} disabled={!data.editable || pending} onValueChange={(v) => save({ jobId: v === NONE ? null : v })}>
            <SelectTrigger className="h-11 w-full md:h-8" aria-label="Progetto collegato"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Nessun progetto</SelectItem>
              {data.customerJobs.map((j) => (
                <SelectItem key={j.id} value={j.id}>{j.code} · {j.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {data.job && (
            <Link href={`/progetti/${data.job.id}`} className="mt-1 inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline">
              Apri il progetto <ExternalLink aria-hidden className="size-3" />
            </Link>
          )}
        </Block>
      )}

      <Block title="Sito o dominio">
        <Label htmlFor={domainId} className="sr-only">Sito o dominio</Label>
        <Input
          id={domainId}
          value={domain}
          disabled={!data.editable || pending}
          placeholder="esempio.it"
          onChange={(e) => setDomain(e.target.value)}
          onBlur={() => domain.trim() !== (data.domain ?? "") && save({ domain: domain.trim() })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-11 md:h-8"
        />
      </Block>

      {data.sla.kind && (
        <Block title="Scadenza">
          <p className={cn(slaTone(data.sla.state))}>{slaText(data.sla)}</p>
          {data.slaDue && (
            <p className="text-xs text-muted-foreground">
              entro {new Date(data.slaDue).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" })}
            </p>
          )}
        </Block>
      )}

      {data.ai && (
        <Block title="Analisi dell'assistente">
          {data.ai.summary && <p>{data.ai.summary}</p>}
          {data.ai.sentiment && <p className="text-xs text-muted-foreground">Tono del cliente: {TICKET_SENTIMENT_LABELS[data.ai.sentiment]}</p>}
          {data.ai.blocking && <p className="text-xs font-medium text-destructive">Il problema blocca il lavoro del cliente</p>}
          {data.ai.reason && <p className="text-xs text-muted-foreground">{data.ai.reason}</p>}
          {data.ai.missingInfo.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-medium">Cosa manca</p>
              <ul className="ml-4 list-disc text-xs text-muted-foreground">
                {data.ai.missingInfo.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
              {data.editable && (
                <Button variant="outline" size="sm" className="mt-2 h-11 md:h-8" onClick={ask}>
                  Chiedi al cliente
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
                toast.success("Nuova analisi in coda");
                router.refresh();
              } else toast.error(r.error);
            })
          }
        >
          <RefreshCw aria-hidden /> Rianalizza con l&apos;assistente
        </Button>
      )}

      {data.csat && (
        <Block title="Voto del cliente">
          <p>{data.csat.rating} su 5</p>
          {data.csat.comment && <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{data.csat.comment}</p>}
        </Block>
      )}

      <RelatedList title="Altre richieste di questa persona" items={data.others} />
      <RelatedList title="Richieste simili già risolte" items={data.similar} />

      <div className="flex flex-wrap gap-2">
        {data.mailMessageId && (
          <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
            <Link href={`/posta?m=${encodeURIComponent(data.mailMessageId)}`}>
              <Mail aria-hidden /> Apri nella Posta
            </Link>
          </Button>
        )}
        {data.portalUrl && (
          <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={copy}>
            <Copy aria-hidden /> Copia link del portale
          </Button>
        )}
      </div>

      <Dialog open={pick} onOpenChange={setPick}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{data.customer ? "Cambia cliente" : "Collega un cliente"}</DialogTitle>
            <DialogDescription>Il progetto collegato si toglie se non appartiene al nuovo cliente.</DialogDescription>
          </DialogHeader>
          <CustomerPicker value={chosen} onChange={setChosen} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPick(false)}>Annulla</Button>
            <Button disabled={!chosen || pending} onClick={() => chosen && save({ customerId: chosen.id, jobId: data.job && data.customer?.id === chosen.id ? data.job.id : null }, "Cliente collegato")}>
              Collega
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
              <span className="text-xs text-muted-foreground">{TICKET_STATUS_LABELS[t.status]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Block>
  );
}
