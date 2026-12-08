"use client";

import { Clock, Copy, Download, Eye, EyeOff, Loader2, Pencil, ReceiptText, Send, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { recordQuoteResponseAction, sendQuoteAction } from "@/app/(app)/progetti/[id]/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { centsToInput, parseEuro } from "@/domain/money";
import { quoteTotals } from "@/domain/quote-totals";
import { isTerminal, STATUS_LABELS, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { daysSince, formatDate, formatDateTime, formatEuro, formatWhen } from "@/lib/format";
import { HIT_44 } from "@/lib/utils";
import type { JobQuote } from "@/server/job-page";
import type { JobQuoteLink } from "@/server/quote-link";
import { StatusBadge } from "./status-badge";
import { showStatusToast } from "./status-toast";

type Decision = "approve" | "reject";
type Channel = "telefono" | "email" | "di_persona";

// client copies (the server module imports the DB); the server validates again
const AMOUNT_INVALID = "Inserisci un importo valido, ad esempio 250,00";
const DESCRIPTION_MAX = 2000;
const CHANNELS: { key: Channel; label: string }[] = [
  { key: "telefono", label: "Telefono" },
  { key: "email", label: "Email" },
  { key: "di_persona", label: "Di persona" },
];
const CHANNEL_TEXT: Record<NonNullable<JobQuote["response"]>["channel"], string> = {
  link: "link",
  telefono: "telefono",
  email: "email",
  di_persona: "di persona",
};

/** Gross cents for the live preview, or null without a valid positive amount or without VAT. */
function vatVisible(net: number | null, vatRate: number): number | null {
  return net !== null && net > 0 && vatRate > 0 ? quoteTotals(net, vatRate).gross : null;
}

/** "Reset on open": a new key for the form each time the dialog opens (state adjusted during render). */
function useOpenGeneration(open: boolean): number {
  const [gen, setGen] = useState(0);
  const [prev, setPrev] = useState(open);
  if (open !== prev) {
    setPrev(open);
    if (open) setGen((g) => g + 1);
  }
  return gen;
}

/**
 * Send or revise the proposal (quote): amount in euros (Italian comma, stored in cents) and description.
 * The only way to reach "Proposta inviata" (also opened by the status menu).
 */
export function QuoteDialog({
  open,
  onOpenChange,
  jobId,
  status,
  current,
  customerEmail,
  attachPdfByDefault = true,
  vatRate = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  status: Status;
  current: Pick<JobQuote, "amountCents" | "description" | "version" | "response"> | null;
  customerEmail: string | null;
  /** Impostazioni › Preventivi: the dialog starts with "Link + PDF allegato". */
  attachPdfByDefault?: boolean;
  /** Impostazioni › Preventivi: VAT rate % for the live "Totale IVA inclusa" preview (0 = none). */
  vatRate?: number;
}) {
  const gen = useOpenGeneration(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <QuoteForm
          key={gen}
          jobId={jobId}
          status={status}
          current={current}
          customerEmail={customerEmail}
          attachPdfByDefault={attachPdfByDefault}
          vatRate={vatRate}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function QuoteForm({
  jobId,
  status,
  current,
  customerEmail,
  attachPdfByDefault,
  vatRate,
  onDone,
}: {
  jobId: string;
  status: Status;
  current: Pick<JobQuote, "amountCents" | "description" | "version" | "response"> | null;
  customerEmail: string | null;
  attachPdfByDefault: boolean;
  vatRate: number;
  onDone: () => void;
}) {
  const router = useRouter();
  const ids = { amount: useId(), description: useId(), error: useId(), how: useId() };
  const [how, setHow] = useState<"pdf" | "link">(attachPdfByDefault ? "pdf" : "link");
  const [amount, setAmount] = useState(current ? centsToInput(current.amountCents) : "");
  const [description, setDescription] = useState(current?.description ?? "");
  const [error, setError] = useState<{ field: "amount" | "description" | null; message: string } | null>(null);
  const [pending, start] = useTransition();
  const revision = !!current;
  // a revision from a later status, or over a recorded answer: say exactly what will happen
  const pastQuote = status === "approvato" || status === "rifiutato" || status === "in_sviluppo" || status === "in_revisione" || status === "online";
  const answer = current?.response ?? null;
  const warning =
    revision && (pastQuote || answer)
      ? [
          pastQuote && `Il progetto tornerà da «${STATUS_LABELS[status]}» a «Proposta inviata».`,
          answer &&
            `La risposta del cliente alla versione ${current!.version} (${answer.decision} il ${formatWhen(answer.at)}) verrà archiviata nella cronologia e il cliente dovrà rispondere di nuovo.`,
        ]
          .filter(Boolean)
          .join(" ")
      : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (cents === null) return setError({ field: "amount", message: AMOUNT_INVALID });
    if (cents <= 0) return setError({ field: "amount", message: "L'importo deve essere maggiore di zero" });
    if (!description.trim()) return setError({ field: "description", message: "Scrivi la descrizione della proposta" });
    setError(null);
    start(async () => {
      const r = await sendQuoteAction(jobId, amount, description, status, current?.version ?? 0, how === "pdf");
      if (!r.ok) {
        setError({ field: null, message: r.error });
        router.refresh(); // e.g. changed meanwhile: the page shows the current state
        return;
      }
      onDone();
      showStatusToast(r, r.version > 1 ? `Proposta aggiornata (versione ${r.version})` : "Proposta inviata");
    });
  }

  const parsedAmount = parseEuro(amount);
  const grossPreview = vatVisible(parsedAmount, vatRate);
  const invalid = (f: "amount" | "description") => (error?.field === f ? true : undefined);
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{revision ? "Aggiorna proposta" : "Invia proposta"}</DialogTitle>
        <DialogDescription>
          {customerEmail
            ? `Il cliente riceve un'email a ${customerEmail} con importo, descrizione e il link per approvare o rifiutare.`
            : "Il cliente non ha un'email: dopo l'invio puoi mandargli il link su WhatsApp."}
          {revision && ` La proposta attuale (versione ${current!.version}) non potrà più essere approvato.`}
        </DialogDescription>
      </DialogHeader>
      {warning && (
        <p
          data-testid="quote-revision-warning"
          className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{warning}</span>
        </p>
      )}
      <div className="grid gap-2">
        <Label htmlFor={ids.amount}>Importo (IVA esclusa)</Label>
        <InputGroup className="h-11 md:h-9">
          <InputGroupInput
            id={ids.amount}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={invalid("amount")}
            aria-describedby={error?.field === "amount" ? ids.error : undefined}
            className="tabular-nums"
            disabled={pending}
          />
          <InputGroupAddon align="inline-end">€</InputGroupAddon>
        </InputGroup>
        {grossPreview && (
          <p className="text-xs text-muted-foreground tabular-nums" data-testid="quote-gross-preview">
            Totale IVA inclusa: {formatEuro(grossPreview)}
          </p>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={ids.description}>Descrizione</Label>
        <Textarea
          id={ids.description}
          rows={5}
          maxLength={DESCRIPTION_MAX}
          placeholder="Cosa comprende: intervento, ricambi, supporto di destinazione, tempi indicativi…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-invalid={invalid("description")}
          aria-describedby={error?.field === "description" ? ids.error : undefined}
          className="min-h-28"
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">Il cliente la legge così com&apos;è nell&apos;email e sulla pagina pubblica.</p>
      </div>
      <div className="grid gap-2">
        <p id={ids.how} className="text-sm font-medium">
          Come lo invii
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          value={how}
          onValueChange={(v) => v && setHow(v as "pdf" | "link")}
          aria-labelledby={ids.how}
          className="grid w-full grid-cols-2"
          disabled={pending}
        >
          <ToggleGroupItem value="pdf" className="h-11 md:h-9" data-testid="quote-how-pdf">
            Link + PDF allegato
          </ToggleGroupItem>
          <ToggleGroupItem value="link" className="h-11 md:h-9" data-testid="quote-how-link">
            Solo link
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">L&apos;apertura del link viene registrata; quella del PDF allegato no.</p>
      </div>
      {error && (
        <p id={ids.error} role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          Invia proposta
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The customer answered by phone, email or in person. */
export function RecordResponseDialog({
  open,
  onOpenChange,
  jobId,
  quote,
  initialDecision,
  emailEnabled,
  customerEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  quote: Pick<JobQuote, "amountCents" | "version">;
  initialDecision?: Decision;
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
}) {
  const gen = useOpenGeneration(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <RecordForm
          key={gen}
          jobId={jobId}
          quote={quote}
          initialDecision={initialDecision}
          emailEnabled={emailEnabled}
          customerEmail={customerEmail}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function RecordForm({
  jobId,
  quote,
  initialDecision,
  emailEnabled,
  customerEmail,
  onDone,
}: {
  jobId: string;
  quote: Pick<JobQuote, "amountCents" | "version">;
  initialDecision?: Decision;
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const ids = { decision: useId(), channel: useId(), email: useId() };
  const [decision, setDecision] = useState<Decision | "">(initialDecision ?? "");
  const [channel, setChannel] = useState<Channel | "">("");
  const target: Status = decision === "reject" ? "rifiutato" : "approvato";
  const emailReason = !customerEmail
    ? "Il cliente non ha un'email"
    : !decision
      ? "Scegli prima la risposta"
      : !emailEnabled[target]
      ? "Email disattivata per questo stato nelle impostazioni"
      : null;
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!decision || !channel) return setError("Scegli la risposta e il canale");
    setError(null);
    start(async () => {
      const r = await recordQuoteResponseAction(jobId, decision, channel, quote.version, sendEmail && !emailReason);
      if (!r.ok) {
        setError(r.error);
        router.refresh();
        return;
      }
      onDone();
      showStatusToast(r, `Risposta registrata · ${r.label}`);
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Registra risposta</DialogTitle>
        <DialogDescription>
          Proposta{quote.version > 1 ? ` versione ${quote.version}` : ""} di {formatEuro(quote.amountCents)}: usa questa
          funzione quando il cliente risponde per telefono, email o di persona.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <p id={ids.decision} className="text-sm font-medium">
          Risposta del cliente
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          value={decision}
          onValueChange={(v) => setDecision(v as Decision | "")}
          aria-labelledby={ids.decision}
          className="grid w-full grid-cols-2"
          disabled={pending}
        >
          <ToggleGroupItem value="approve" className="h-11 md:h-9 data-[state=on]:border-emerald-600/40 data-[state=on]:bg-emerald-500/10">
            Approvato
          </ToggleGroupItem>
          <ToggleGroupItem value="reject" className="h-11 md:h-9 data-[state=on]:border-rose-600/40 data-[state=on]:bg-rose-500/10">
            Rifiutato
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="grid gap-2">
        <p id={ids.channel} className="text-sm font-medium">
          Canale
        </p>
        <ToggleGroup
          type="single"
          variant="outline"
          value={channel}
          onValueChange={(v) => setChannel(v as Channel | "")}
          aria-labelledby={ids.channel}
          className="grid w-full grid-cols-3"
          disabled={pending}
        >
          {CHANNELS.map((c) => (
            <ToggleGroupItem key={c.key} value={c.key} className="h-11 md:h-9">
              {c.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={ids.email}>Invia email al cliente</Label>
          <p className="truncate text-xs text-muted-foreground">{emailReason ?? customerEmail}</p>
        </div>
        <Switch
          id={ids.email}
          checked={sendEmail && !emailReason}
          onCheckedChange={setSendEmail}
          disabled={!!emailReason || pending}
          className={HIT_44}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Registra
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Operator quote card on the job page: amount, description, version, sent date, the answer. */
export function QuoteCard({
  jobId,
  status,
  quote,
  emailEnabled,
  customerEmail,
  attachPdfByDefault,
  vatRate,
}: {
  jobId: string;
  status: Status;
  quote: JobQuote | null;
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
  attachPdfByDefault: boolean;
  vatRate: number;
}) {
  const hydrated = useHydrated();
  const titleId = useId();
  const [sendOpen, setSendOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const closed = isTerminal(status);
  const r = quote?.response;
  const [now] = useState(() => Date.now());

  return (
    <Card role="region" aria-labelledby={titleId} data-hydrated={hydrated}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 font-semibold">
          <h2 id={titleId}>Proposta</h2>
          {quote && quote.version > 1 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              versione {quote.version}
            </span>
          )}
        </CardTitle>
        {!closed && (
          <Button
            type="button"
            variant={quote ? "outline" : "default"}
            size="sm"
            className="h-11 md:h-8"
            disabled={!hydrated}
            onClick={() => setSendOpen(true)}
          >
            {quote ? <Pencil aria-hidden /> : <Send aria-hidden />}
            {quote ? "Aggiorna proposta" : "Invia proposta"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!quote ? (
          <p className="flex gap-2 text-muted-foreground">
            <ReceiptText className="mt-0.5 size-4 shrink-0" aria-hidden />
            {closed
              ? "Nessuna proposta inviata."
              : "Nessuna proposta inviata. Indica importo e descrizione: il cliente li riceve con il link per approvare o rifiutare."}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatEuro(quote.amountCents)}</p>
                {vatRate > 0 && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    + IVA ({formatEuro(quoteTotals(quote.amountCents, vatRate).gross)} IVA inclusa)
                  </p>
                )}
              </div>
              {quote.sentAt && <p className="text-xs text-muted-foreground">Inviato il {formatDateTime(quote.sentAt)}</p>}
            </div>
            <p className="break-words whitespace-pre-wrap">{quote.description}</p>
            {quote.pending && quote.validUntil && now > quote.validUntil.getTime() && (
              <p className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300" data-testid="quote-expired-badge">
                <Clock className="size-3.5 shrink-0" aria-hidden />
                Scaduto il {formatDate(quote.validUntil)}
              </p>
            )}
            {quote.response?.afterExpiry && quote.validUntil && (
              <p
                role="note"
                data-testid="quote-after-expiry"
                className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                Approvato dopo la scadenza del {formatDate(quote.validUntil)}: verifica prezzi e tempi prima di partire
              </p>
            )}
            {quote.link && <QuoteTracking jobId={jobId} quote={quote} link={quote.link} hydrated={hydrated} />}
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              {r ? (
                <div className="min-w-0 space-y-1">
                  <StatusBadge status={r.decision} />
                  <p className="text-xs text-muted-foreground">
                    {r.channel === "link" ? (
                      <>
                        <span className="font-medium text-foreground">{r.name}</span> · via link · {formatDateTime(r.at)}
                        {r.ip && <> · IP {r.ip}</>}
                      </>
                    ) : (
                      <>
                        Via {CHANNEL_TEXT[r.channel]}
                        {r.recordedBy && (
                          <>
                            {" "}
                            · registrata da <span className="font-medium text-foreground">{r.recordedBy}</span>
                          </>
                        )}{" "}
                        · {formatDateTime(r.at)}
                      </>
                    )}
                  </p>
                </div>
              ) : quote.pending ? (
                <p className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                  <Clock className="size-4 shrink-0" aria-hidden />
                  In attesa di risposta del cliente
                </p>
              ) : (
                <p className="text-muted-foreground">Nessuna risposta registrata per questa proposta.</p>
              )}
              {quote.pending && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 shrink-0 bg-background md:h-8"
                  disabled={!hydrated}
                  onClick={() => setRecordOpen(true)}
                >
                  Registra risposta
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>

      <QuoteDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        jobId={jobId}
        status={status}
        current={quote}
        customerEmail={customerEmail}
        attachPdfByDefault={attachPdfByDefault}
        vatRate={vatRate}
      />
      {quote && (
        <RecordResponseDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          jobId={jobId}
          quote={quote}
          emailEnabled={emailEnabled}
          customerEmail={customerEmail}
        />
      )}
    </Card>
  );
}

const KIND_LABEL = { fetch: "Visita automatica", open: "Pagina preventivo", pdf: "PDF scaricato" } as const;

/** "Aperto 3 volte, l'ultima il …" style summary of one link (also used compactly for older versions). */
function openSummary(l: JobQuoteLink): string {
  const parts = [l.openCount === 1 ? "Aperto 1 volta" : `Aperto ${l.openCount} volte`];
  if (l.pdfDownloadCount > 0) parts.push(l.pdfDownloadCount === 1 ? "PDF scaricato 1 volta" : `PDF scaricato ${l.pdfDownloadCount} volte`);
  return parts.join(" · ");
}

/** Whether and when the customer opened the quote link, copy/PDF tools and the visit list. */
function QuoteTracking({ jobId, quote, link, hydrated }: { jobId: string; quote: JobQuote; link: JobQuoteLink; hydrated: boolean }) {
  const [details, setDetails] = useState(false);
  const [auto, setAuto] = useState(false);
  const autoId = useId();
  const opened = !!link.firstOpenedAt;
  const total = link.openCount + link.pdfDownloadCount;
  const views = link.views.filter((v) => auto || (!v.bot && v.kind !== "fetch"));

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success("Link copiato");
    } catch {
      toast.error("Copia non riuscita: copia il link a mano", { description: link.url });
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3" data-testid="quote-tracking">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="flex items-center gap-2 font-medium" data-testid="quote-open-state">
            <span className={opened ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-muted-foreground/60"} aria-hidden />
            {opened ? <>Aperto il {formatDateTime(link.firstOpenedAt!)}{link.firstDevice ? ` · ${link.firstDevice}` : ""}</> : "Non ancora aperto"}
          </p>
          <p className="text-xs text-muted-foreground">
            {opened
              ? total > 1
                ? `${openSummary(link)}, l'ultima il ${formatDateTime(link.lastOpenedAt!)}`
                : link.pdfDownloadCount > 0 && link.openCount === 0
                  ? "Ha scaricato il PDF"
                  : null
              : link.sentAt
                ? `Inviato ${daysSince(link.sentAt) === 0 ? "oggi" : daysSince(link.sentAt) === 1 ? "ieri" : `${daysSince(link.sentAt)} giorni fa`}${link.pdfAttached ? " con il PDF allegato" : " solo come link"}`
                : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" disabled={!hydrated} onClick={copy}>
            <Copy aria-hidden /> Copia link
          </Button>
          <Button asChild variant="ghost" size="sm" className="h-11 md:h-8">
            <a href={`/api/jobs/${jobId}/quote/pdf?version=${link.version}`} target="_blank" rel="noreferrer">
              <Download aria-hidden /> Scarica PDF
            </a>
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" disabled={!hydrated} aria-expanded={details} onClick={() => setDetails((d) => !d)}>
            {opened ? <Eye aria-hidden /> : <EyeOff aria-hidden />} Dettagli
          </Button>
        </div>
      </div>
      {details && (
        <div className="space-y-2 border-t pt-2" data-testid="quote-views">
          <div className="flex items-center gap-2">
            <Switch id={autoId} checked={auto} onCheckedChange={setAuto} className={HIT_44} />
            <Label htmlFor={autoId} className="text-xs font-normal">
              Mostra anche anteprime automatiche
            </Label>
          </div>
          {auto && (
            <p className="text-xs text-muted-foreground">
              Scanner antispam e anteprime di WhatsApp/Telegram: non sono il cliente.
            </p>
          )}
          {views.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nessuna visita registrata.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {views.map((v, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-x-3 text-muted-foreground">
                  <span>
                    {v.kind === "open" && v.source === "progetto" ? "Pagina progetto" : KIND_LABEL[v.kind]}
                    {v.bot ? " (bot)" : ""} · {v.device}
                  </span>
                  <time>{formatDateTime(v.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Anteprima: le tue visite non vengono contate. L&apos;apertura del PDF allegato non è tracciabile.</p>
      {quote.olderLinks.length > 0 && (
        <ul className="border-t pt-2 text-xs text-muted-foreground">
          {quote.olderLinks.map((o) => (
            <li key={o.version}>
              v{o.version}: {o.firstOpenedAt ? openSummary(o).toLowerCase() : "mai aperto"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
