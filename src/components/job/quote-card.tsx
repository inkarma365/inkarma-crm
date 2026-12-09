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
import { isTerminal, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { daysSince } from "@/lib/format";
import { HIT_44 } from "@/lib/utils";
import type { JobQuote } from "@/server/job-page";
import type { JobQuoteLink } from "@/server/quote-link";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import jobsQuote from "@/i18n/messages/jobs-quote";
import jobsStatus from "@/i18n/messages/jobs-status";
import labels from "@/i18n/messages/labels";
import type { Translator } from "@/i18n/translate";
import { StatusBadge } from "./status-badge";
import { showStatusToast } from "./status-toast";

type Decision = "approve" | "reject";
type Channel = "telefono" | "email" | "di_persona";
type QuoteT = Translator<typeof jobsQuote.it>;

// client copies (the server module imports the DB); the server validates again
const DESCRIPTION_MAX = 2000;
const CHANNELS: Channel[] = ["telefono", "email", "di_persona"];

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
  const t = useT(jobsQuote);
  const tl = useT(labels);
  const tc = useT(common);
  const tj = useT(jobsStatus);
  const format = useFormat();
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
          pastQuote && t("dialog.warnPastQuote", { from: tl(`status.${status}`) }),
          answer &&
            t("dialog.warnAnswer", {
              version: current!.version,
              decision: tl(`status.${answer.decision}`).toLowerCase(),
              when: format.when(answer.at),
            }),
        ]
          .filter(Boolean)
          .join(" ")
      : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseEuro(amount);
    if (cents === null) return setError({ field: "amount", message: t("error.amountInvalid") });
    if (cents <= 0) return setError({ field: "amount", message: t("error.amountPositive") });
    if (!description.trim()) return setError({ field: "description", message: t("error.descriptionRequired") });
    setError(null);
    start(async () => {
      const r = await sendQuoteAction(jobId, amount, description, status, current?.version ?? 0, how === "pdf");
      if (!r.ok) {
        setError({ field: null, message: r.error });
        router.refresh(); // e.g. changed meanwhile: the page shows the current state
        return;
      }
      onDone();
      showStatusToast(tj, r, r.version > 1 ? tj("toast.quoteUpdated", { version: r.version }) : tj("toast.quoteSent"));
    });
  }

  const parsedAmount = parseEuro(amount);
  const grossPreview = vatVisible(parsedAmount, vatRate);
  const invalid = (f: "amount" | "description") => (error?.field === f ? true : undefined);
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{revision ? t("title.update") : t("title.send")}</DialogTitle>
        <DialogDescription>
          {customerEmail ? t("dialog.descCustomer", { email: customerEmail }) : t("dialog.descNoEmail")}
          {revision && t("dialog.descRevision", { version: current!.version })}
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
        <Label htmlFor={ids.amount}>{t("field.amount")}</Label>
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
            {t("field.grossPreview", { amount: format.euro(grossPreview) })}
          </p>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={ids.description}>{t("field.description")}</Label>
        <Textarea
          id={ids.description}
          rows={5}
          maxLength={DESCRIPTION_MAX}
          placeholder={t("field.placeholder")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-invalid={invalid("description")}
          aria-describedby={error?.field === "description" ? ids.error : undefined}
          className="min-h-28"
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">{t("field.readHint")}</p>
      </div>
      <div className="grid gap-2">
        <p id={ids.how} className="text-sm font-medium">
          {t("how.label")}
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
            {t("how.pdf")}
          </ToggleGroupItem>
          <ToggleGroupItem value="link" className="h-11 md:h-9" data-testid="quote-how-link">
            {t("how.link")}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{t("how.hint")}</p>
      </div>
      {error && (
        <p id={ids.error} role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          {t("title.send")}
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
  const t = useT(jobsQuote);
  const tl = useT(labels);
  const tc = useT(common);
  const tj = useT(jobsStatus);
  const format = useFormat();
  const ids = { decision: useId(), channel: useId(), email: useId() };
  const [decision, setDecision] = useState<Decision | "">(initialDecision ?? "");
  const [channel, setChannel] = useState<Channel | "">("");
  const target: Status = decision === "reject" ? "rifiutato" : "approvato";
  const emailReason = !customerEmail
    ? t("record.noEmail")
    : !decision
      ? t("record.chooseFirst")
      : !emailEnabled[target]
      ? tj("menu.emailOffForStatus")
      : null;
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!decision || !channel) return setError(t("record.chooseBoth"));
    setError(null);
    start(async () => {
      const r = await recordQuoteResponseAction(jobId, decision, channel, quote.version, sendEmail && !emailReason);
      if (!r.ok) {
        setError(r.error);
        router.refresh();
        return;
      }
      onDone();
      showStatusToast(tj, r, tj("toast.answerRecorded", { label: r.label }));
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{t("record.title")}</DialogTitle>
        <DialogDescription>
          {quote.version > 1
            ? t("record.proposalVersionOf", { version: quote.version, amount: format.euro(quote.amountCents) })
            : t("record.proposalOf", { amount: format.euro(quote.amountCents) })}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <p id={ids.decision} className="text-sm font-medium">
          {t("record.answer")}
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
            {tl("status.approvato")}
          </ToggleGroupItem>
          <ToggleGroupItem value="reject" className="h-11 md:h-9 data-[state=on]:border-rose-600/40 data-[state=on]:bg-rose-500/10">
            {tl("status.rifiutato")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="grid gap-2">
        <p id={ids.channel} className="text-sm font-medium">
          {t("record.channel")}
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
            <ToggleGroupItem key={c} value={c} className="h-11 md:h-9">
              {t(`record.channels.${c}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={ids.email}>{tj("dialog.sendEmail")}</Label>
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
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {t("record.submit")}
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
  const t = useT(jobsQuote);
  const tl = useT(labels);
  const format = useFormat();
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
          <h2 id={titleId}>{t("card.title")}</h2>
          {quote && quote.version > 1 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {t("card.version", { version: quote.version })}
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
            {quote ? t("title.update") : t("title.send")}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!quote ? (
          <p className="flex gap-2 text-muted-foreground">
            <ReceiptText className="mt-0.5 size-4 shrink-0" aria-hidden />
            {closed ? t("card.noneClosed") : t("card.noneOpen")}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">{format.euro(quote.amountCents)}</p>
                {vatRate > 0 && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {t("card.vat", { amount: format.euro(quoteTotals(quote.amountCents, vatRate).gross) })}
                  </p>
                )}
              </div>
              {quote.sentAt && <p className="text-xs text-muted-foreground">{t("card.sent", { when: format.dateTime(quote.sentAt) })}</p>}
            </div>
            <p className="break-words whitespace-pre-wrap">{quote.description}</p>
            {quote.pending && quote.validUntil && now > quote.validUntil.getTime() && (
              <p className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300" data-testid="quote-expired-badge">
                <Clock className="size-3.5 shrink-0" aria-hidden />
                {t("card.expired", { date: format.date(quote.validUntil) })}
              </p>
            )}
            {quote.response?.afterExpiry && quote.validUntil && (
              <p
                role="note"
                data-testid="quote-after-expiry"
                className="flex gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t("card.afterExpiry", { date: format.date(quote.validUntil) })}
              </p>
            )}
            {quote.link && <QuoteTracking jobId={jobId} quote={quote} link={quote.link} hydrated={hydrated} />}
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              {r ? (
                <div className="min-w-0 space-y-1">
                  <StatusBadge status={r.decision} labelText={tl(`status.${r.decision}`)} />
                  <p className="text-xs text-muted-foreground">
                    {r.channel === "link" ? (
                      <>
                        <span className="font-medium text-foreground">{r.name}</span> · {t("card.viaLink")} · {format.dateTime(r.at)}
                        {r.ip && <> · {t("card.ip", { ip: r.ip })}</>}
                      </>
                    ) : (
                      <>
                        {t(`card.via.${r.channel}`)}
                        {r.recordedBy && (
                          <>
                            {" "}
                            · {t("card.recordedBy")} <span className="font-medium text-foreground">{r.recordedBy}</span>
                          </>
                        )}{" "}
                        · {format.dateTime(r.at)}
                      </>
                    )}
                  </p>
                </div>
              ) : quote.pending ? (
                <p className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                  <Clock className="size-4 shrink-0" aria-hidden />
                  {t("card.waiting")}
                </p>
              ) : (
                <p className="text-muted-foreground">{t("card.noAnswer")}</p>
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
                  {t("card.recordButton")}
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

/** "Aperto 3 volte · PDF scaricato 1 volta" style summary of one link (also used compactly for older versions). */
function openSummary(l: JobQuoteLink, t: QuoteT): string {
  const parts = [t.plural("tracking.summaryOpen", l.openCount)];
  if (l.pdfDownloadCount > 0) parts.push(t.plural("tracking.summaryPdf", l.pdfDownloadCount));
  return parts.join(" · ");
}

/** "Inviato oggi / ieri / N giorni fa", with or without the PDF attached. */
function sentText(days: number, withPdf: boolean, t: QuoteT): string {
  if (days === 0) return withPdf ? t("tracking.sentTodayPdf") : t("tracking.sentTodayLink");
  if (days === 1) return withPdf ? t("tracking.sentYesterdayPdf") : t("tracking.sentYesterdayLink");
  return withPdf ? t("tracking.sentDaysPdf", { days }) : t("tracking.sentDaysLink", { days });
}

/** Whether and when the customer opened the quote link, copy/PDF tools and the visit list. */
function QuoteTracking({ jobId, quote, link, hydrated }: { jobId: string; quote: JobQuote; link: JobQuoteLink; hydrated: boolean }) {
  const t = useT(jobsQuote);
  const format = useFormat();
  const [details, setDetails] = useState(false);
  const [auto, setAuto] = useState(false);
  const autoId = useId();
  const opened = !!link.firstOpenedAt;
  const total = link.openCount + link.pdfDownloadCount;
  const views = link.views.filter((v) => auto || (!v.bot && v.kind !== "fetch"));

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success(t("tracking.copied"));
    } catch {
      toast.error(t("tracking.copyFailed"), { description: link.url });
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3" data-testid="quote-tracking">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="flex items-center gap-2 font-medium" data-testid="quote-open-state">
            <span className={opened ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-muted-foreground/60"} aria-hidden />
            {opened
              ? link.firstDevice
                ? t("tracking.openedAtDevice", { when: format.dateTime(link.firstOpenedAt!), device: link.firstDevice })
                : t("tracking.openedAt", { when: format.dateTime(link.firstOpenedAt!) })
              : t("tracking.notOpened")}
          </p>
          <p className="text-xs text-muted-foreground">
            {opened
              ? total > 1
                ? t("tracking.summaryLast", { summary: openSummary(link, t), when: format.dateTime(link.lastOpenedAt!) })
                : link.pdfDownloadCount > 0 && link.openCount === 0
                  ? t("tracking.pdfOnly")
                  : null
              : link.sentAt
                ? sentText(daysSince(link.sentAt), link.pdfAttached, t)
                : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" disabled={!hydrated} onClick={copy}>
            <Copy aria-hidden /> {t("tracking.copy")}
          </Button>
          <Button asChild variant="ghost" size="sm" className="h-11 md:h-8">
            <a href={`/api/jobs/${jobId}/quote/pdf?version=${link.version}`} target="_blank" rel="noreferrer">
              <Download aria-hidden /> {t("tracking.pdf")}
            </a>
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" disabled={!hydrated} aria-expanded={details} onClick={() => setDetails((d) => !d)}>
            {opened ? <Eye aria-hidden /> : <EyeOff aria-hidden />} {t("tracking.details")}
          </Button>
        </div>
      </div>
      {details && (
        <div className="space-y-2 border-t pt-2" data-testid="quote-views">
          <div className="flex items-center gap-2">
            <Switch id={autoId} checked={auto} onCheckedChange={setAuto} className={HIT_44} />
            <Label htmlFor={autoId} className="text-xs font-normal">
              {t("tracking.autoToggle")}
            </Label>
          </div>
          {auto && (
            <p className="text-xs text-muted-foreground">
              {t("tracking.autoHint")}
            </p>
          )}
          {views.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("tracking.noVisits")}</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {views.map((v, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-x-3 text-muted-foreground">
                  <span>
                    {v.kind === "open" && v.source === "progetto" ? t("tracking.kind.projectPage") : t(`tracking.kind.${v.kind}`)}
                    {v.bot ? t("tracking.bot") : ""} · {v.device}
                  </span>
                  <time>{format.dateTime(v.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("tracking.note")}</p>
      {quote.olderLinks.length > 0 && (
        <ul className="border-t pt-2 text-xs text-muted-foreground">
          {quote.olderLinks.map((o) => (
            <li key={o.version}>
              {t("tracking.older", { version: o.version, state: o.firstOpenedAt ? openSummary(o, t).toLowerCase() : t("tracking.neverOpened") })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
