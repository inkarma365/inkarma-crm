"use client";

import { Clock, Loader2, Pencil, ReceiptText, Send, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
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
import { isTerminal, STATUS_LABELS, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, formatEuro, formatWhen } from "@/lib/format";
import { HIT_44 } from "@/lib/utils";
import type { JobQuote } from "@/server/job-page";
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  status: Status;
  current: Pick<JobQuote, "amountCents" | "description" | "version" | "response"> | null;
  customerEmail: string | null;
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
  onDone,
}: {
  jobId: string;
  status: Status;
  current: Pick<JobQuote, "amountCents" | "description" | "version" | "response"> | null;
  customerEmail: string | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const ids = { amount: useId(), description: useId(), error: useId() };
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
      const r = await sendQuoteAction(jobId, amount, description, status, current?.version ?? 0);
      if (!r.ok) {
        setError({ field: null, message: r.error });
        router.refresh(); // e.g. changed meanwhile: the page shows the current state
        return;
      }
      onDone();
      showStatusToast(r, r.version > 1 ? `Proposta aggiornata (versione ${r.version})` : "Proposta inviata");
    });
  }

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
        <Label htmlFor={ids.amount}>Importo</Label>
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
}: {
  jobId: string;
  status: Status;
  quote: JobQuote | null;
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
}) {
  const hydrated = useHydrated();
  const titleId = useId();
  const [sendOpen, setSendOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const closed = isTerminal(status);
  const r = quote?.response;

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
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatEuro(quote.amountCents)}</p>
              {quote.sentAt && <p className="text-xs text-muted-foreground">Inviato il {formatDateTime(quote.sentAt)}</p>}
            </div>
            <p className="break-words whitespace-pre-wrap">{quote.description}</p>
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
