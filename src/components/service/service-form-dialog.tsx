"use client";

import { CalendarSync, Loader2, Plus } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { createServiceAction, updateServiceAction } from "@/components/service/actions";
import type { ServiceFormData, ServiceFormOptions } from "@/components/service/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { centsToInput, parseEuro } from "@/domain/money";
import { useT } from "@/i18n/client";
import calendarService from "@/i18n/messages/calendar-service";
import common from "@/i18n/messages/common";
import { PAYMENT_METHOD_OPTIONS, type PaymentMethod } from "@/domain/payment";
import { parseReminderDays, REMINDER_DAYS_ERROR } from "@/domain/reminder-days";

/** Value of the "nothing chosen" option of the optional selects (Radix forbids an empty value). */
const NONE = "none";

/** Same rule as the server's addMonthsClamped, kept local so this client file pulls in no db code. */
function addMonths(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

/** "Aggiungi servizio": a button that opens the form. */
export function AddServiceButton({ customerId, options }: { customerId: string; options: ServiceFormOptions }) {
  const t = useT(calendarService);
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1);
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 md:h-9">
          <Plus aria-hidden />
          {t("form.add")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <ServiceForm key={gen} customerId={customerId} options={options} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Controlled dialog for a new add-on of `parent` (opened from its row menu). */
export function AddonServiceDialog({
  open,
  onOpenChange,
  customerId,
  options,
  parent,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  customerId: string;
  options: ServiceFormOptions;
  parent: { id: string; paymentMethod: PaymentMethod | null };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        {open && (
          <ServiceForm
            customerId={customerId}
            options={options}
            preset={{ parentServiceId: parent.id, kind: "spazio_aggiuntivo", paymentMethod: parent.paymentMethod }}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Controlled dialog to edit an existing service (opened from the row menu). */
export function EditServiceDialog({
  open,
  onOpenChange,
  customerId,
  options,
  service,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  customerId: string;
  options: ServiceFormOptions;
  service: ServiceFormData;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        {open && <ServiceForm customerId={customerId} options={options} service={service} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

type Field = "description" | "priceCents" | "costCents" | "nextRenewalAt" | "startedAt" | "reminderDays" | null;

function ServiceForm({
  customerId,
  options,
  service,
  preset,
  onDone,
}: {
  customerId: string;
  options: ServiceFormOptions;
  service?: ServiceFormData;
  /** Starting values of a new service. */
  preset?: Partial<Pick<ServiceFormData, "parentServiceId" | "kind" | "paymentMethod">>;
  onDone: () => void;
}) {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const t = useT(calendarService);
  const tc = useT(common);
  const monthsOf = (p: string) => options.periods.find((x) => x.value === p)?.months ?? 12;
  const [kind, setKind] = useState(service?.kind ?? preset?.kind ?? "hosting");
  const [description, setDescription] = useState(service?.description ?? "");
  const [domainId, setDomainId] = useState(service?.domainId ?? NONE);
  const [parentId, setParentId] = useState(service?.parentServiceId ?? preset?.parentServiceId ?? NONE);
  const [paymentMethod, setPaymentMethod] = useState<string>((service ? service.paymentMethod : preset?.paymentMethod) ?? NONE);
  const [customDays, setCustomDays] = useState(!!service?.reminderDays);
  const [reminderDays, setReminderDays] = useState(service?.reminderDays?.join(", ") ?? "");
  const [provider, setProvider] = useState(service?.provider ?? "");
  const [price, setPrice] = useState(service ? centsToInput(service.priceCents) : "");
  const [cost, setCost] = useState(service?.costCents != null ? centsToInput(service.costCents) : "");
  const [period, setPeriod] = useState(service?.period ?? "annuale");
  const [startedAt, setStartedAt] = useState(service?.startedAt ?? (service ? "" : today()));
  const [nextRenewalAt, setNextRenewalAt] = useState(service?.nextRenewalAt ?? addMonths(today(), 12));
  // the proposed renewal follows start + period until the operator types their own date
  const [renewalTouched, setRenewalTouched] = useState(!!service);
  const [autoRenew, setAutoRenew] = useState(service?.autoRenew ?? true);
  const [reminderEnabled, setReminderEnabled] = useState(service?.reminderEnabled ?? true);
  const [notes, setNotes] = useState(service?.notes ?? "");
  const [error, setError] = useState<{ field: Field; message: string } | null>(null);
  const [pending, start] = useTransition();

  const propose = (start: string, p: string) => {
    if (!renewalTouched && start) setNextRenewalAt(addMonths(start, monthsOf(p)));
  };
  // active main services, plus the current one even if ended; never the service itself
  const parents = options.parents.filter((x) => x.id !== service?.id && (!x.cancelled || x.id === service?.parentServiceId));
  const parent = parents.find((x) => x.id === parentId);
  const hasChildren = (service?.childCount ?? 0) > 0;
  const canAlign = !!parent && (!startedAt || parent.nextRenewalAt > startedAt);
  const [aligned, setAligned] = useState(false);
  const leadDays = options.defaultLeadDays[period] ?? [];
  const fail = (field: Field, message: string) => {
    setError({ field, message });
    if (field) document.getElementById(id(field))?.focus();
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!description.trim()) return fail("description", t("validation.description"));
    const priceCents = parseEuro(price.trim() || "0");
    if (priceCents === null) return fail("priceCents", t("validation.price"));
    const costCents = cost.trim() ? parseEuro(cost.trim()) : null;
    if (cost.trim() && costCents === null) return fail("costCents", t("validation.cost"));
    if (!nextRenewalAt) return fail("nextRenewalAt", t("validation.nextRenewal"));
    const days = customDays ? parseReminderDays(reminderDays) : null;
    if (customDays && !days) return fail("reminderDays", REMINDER_DAYS_ERROR);
    const payload = {
      kind,
      description,
      domainId: domainId === NONE ? null : domainId,
      parentServiceId: parentId === NONE || hasChildren ? null : parentId,
      paymentMethod: paymentMethod === NONE ? null : paymentMethod,
      reminderDays: days,
      provider,
      priceCents,
      costCents,
      period,
      startedAt: startedAt || null,
      nextRenewalAt,
      autoRenew,
      reminderEnabled,
      notes,
    };
    start(async () => {
      const r = service ? await updateServiceAction(service.id, customerId, payload) : await createServiceAction(customerId, payload);
      if (!r.ok) return fail(null, r.error);
      toast.success(service ? t("form.updated") : t("form.added"));
      onDone();
    });
  }

  const err = (k: Field) =>
    error?.field === k && (
      <p id={id(`${k}-error`)} role="alert" className="text-sm text-destructive">
        {error.message}
      </p>
    );
  const inv = (k: Field) => (error?.field === k ? true : undefined);
  const desc = (k: Field) => (error?.field === k ? id(`${k}-error`) : undefined);

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{service ? t("form.titleEdit") : preset?.parentServiceId ? "Nuovo servizio aggiuntivo" : t("form.titleNew")}</DialogTitle>
        <DialogDescription>{t("form.intro")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={id("kind")}>{t("form.kind")}</Label>
          <Select value={kind} onValueChange={setKind} disabled={pending}>
            <SelectTrigger id={id("kind")} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.kinds.map((k) => (
                <SelectItem key={k.value} value={k.value}>
                  {k.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={id("period")}>{t("form.period")}</Label>
          <Select
            value={period}
            onValueChange={(p) => {
              setPeriod(p);
              propose(startedAt, p);
            }}
            disabled={pending}
          >
            <SelectTrigger id={id("period")} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.periods.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("description")}>{t("form.description")}</Label>
        <Input
          id={id("description")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          placeholder={t("form.descriptionPlaceholder")}
          aria-invalid={inv("description")}
          aria-describedby={desc("description")}
          className="h-11 md:h-9"
          disabled={pending}
          autoComplete="off"
        />
        {err("description")}
      </div>

      {hasChildren ? (
        <p className="text-sm text-muted-foreground">Questo è un servizio principale: ha {service!.childCount === 1 ? "un servizio aggiuntivo" : `${service!.childCount} servizi aggiuntivi`}.</p>
      ) : (
        parents.length > 0 && (
          <div className="grid gap-2">
            <Label htmlFor={id("parent")}>Servizio principale (facoltativo)</Label>
            <Select
              value={parentId}
              onValueChange={(v) => {
                setParentId(v);
                setAligned(false);
              }}
              disabled={pending}
            >
              <SelectTrigger id={id("parent")} className="h-11! w-full md:h-9!">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nessuno</SelectItem>
                {parents.map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.description}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )
      )}

      {options.domains.length > 0 && (
        <div className="grid gap-2">
          <Label htmlFor={id("domain")}>{t("form.domain")}</Label>
          <Select value={domainId} onValueChange={setDomainId} disabled={pending}>
            <SelectTrigger id={id("domain")} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tc("none")}</SelectItem>
              {options.domains.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={id("priceCents")}>{t("form.price")}</Label>
          <Input
            id={id("priceCents")}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            placeholder="120,00"
            aria-invalid={inv("priceCents")}
            aria-describedby={desc("priceCents")}
            className="h-11 md:h-9"
            disabled={pending}
            autoComplete="off"
          />
          {err("priceCents")}
        </div>
        <div className="grid gap-2">
          <Label htmlFor={id("costCents")}>{t("form.cost")}</Label>
          <Input
            id={id("costCents")}
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            inputMode="decimal"
            placeholder="80,00"
            aria-invalid={inv("costCents")}
            aria-describedby={desc("costCents")}
            className="h-11 md:h-9"
            disabled={pending}
            autoComplete="off"
          />
          {err("costCents")}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={id("provider")}>{t("form.provider")}</Label>
          <Input
            id={id("provider")}
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            maxLength={100}
            placeholder="Aruba, SiteGround…"
            className="h-11 md:h-9"
            disabled={pending}
            autoComplete="off"
          />
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor={id("paymentMethod")}>Metodo di pagamento</Label>
          <Select value={paymentMethod} onValueChange={setPaymentMethod} disabled={pending}>
            <SelectTrigger id={id("paymentMethod")} className="h-11! w-full md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Non indicato</SelectItem>
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={id("startedAt")}>{t("form.startedAt")}</Label>
          <Input
            id={id("startedAt")}
            type="date"
            value={startedAt}
            onChange={(e) => {
              setStartedAt(e.target.value);
              propose(e.target.value, period);
            }}
            className="h-11 md:h-9"
            disabled={pending}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={id("nextRenewalAt")}>{t("form.nextRenewal")}</Label>
          <Input
            id={id("nextRenewalAt")}
            type="date"
            value={nextRenewalAt}
            onChange={(e) => {
              setNextRenewalAt(e.target.value);
              setRenewalTouched(true);
            }}
            aria-invalid={inv("nextRenewalAt")}
            aria-describedby={desc("nextRenewalAt")}
            className="h-11 md:h-9"
            disabled={pending}
          />
          {err("nextRenewalAt")}
        </div>
      </div>

      {parent && (
        <div className="grid justify-items-start gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 md:h-8"
            disabled={pending || !canAlign}
            onClick={() => {
              setNextRenewalAt(parent.nextRenewalAt);
              setRenewalTouched(true);
              setAligned(true);
            }}
          >
            <CalendarSync aria-hidden />
            Allinea alla scadenza del principale
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {!canAlign
              ? "La scadenza del principale non è successiva alla data di inizio."
              : aligned && nextRenewalAt === parent.nextRenewalAt
                ? "Il primo periodo è più corto: adegua il prezzo se serve."
                : ""}
          </p>
        </div>
      )}

      <div className="grid gap-1">
        <div className="flex min-h-11 items-center gap-3 md:min-h-0">
          <Checkbox id={id("autoRenew")} checked={autoRenew} onCheckedChange={(v) => setAutoRenew(v === true)} disabled={pending} className="size-5" />
          <Label htmlFor={id("autoRenew")} className="flex-1 cursor-pointer font-normal">
            {t("form.autoRenew")}
          </Label>
        </div>
        <div className="flex min-h-11 items-center gap-3 md:min-h-0">
          <Checkbox
            id={id("reminderEnabled")}
            checked={reminderEnabled}
            onCheckedChange={(v) => setReminderEnabled(v === true)}
            disabled={pending}
            className="size-5"
          />
          <Label htmlFor={id("reminderEnabled")} className="flex-1 cursor-pointer font-normal">
            {t("form.reminder")}
          </Label>
        </div>
      </div>

      <fieldset className="grid gap-2" disabled={pending}>
        <legend className="mb-1 text-sm font-medium">Avvisi di scadenza</legend>
        <RadioGroup value={customDays ? "custom" : "default"} onValueChange={(v) => setCustomDays(v === "custom")} className="gap-1">
          <div className="flex min-h-11 items-center gap-3 md:min-h-6">
            <RadioGroupItem value="default" id={id("days-default")} />
            <Label htmlFor={id("days-default")} className="flex-1 cursor-pointer font-normal">
              Come da impostazioni ({leadDays.join(", ")} {leadDays.length === 1 && leadDays[0] === 1 ? "giorno" : "giorni"} prima)
            </Label>
          </div>
          <div className="flex min-h-11 items-center gap-3 md:min-h-6">
            <RadioGroupItem value="custom" id={id("days-custom")} />
            <Label htmlFor={id("days-custom")} className="flex-1 cursor-pointer font-normal">
              Personalizzati
            </Label>
          </div>
        </RadioGroup>
        {customDays && (
          <div className="grid gap-2">
            <Label htmlFor={id("reminderDays")}>Giorni di preavviso, separati da virgola</Label>
            <Input
              id={id("reminderDays")}
              value={reminderDays}
              onChange={(e) => setReminderDays(e.target.value)}
              inputMode="numeric"
              placeholder="60, 30, 7"
              aria-invalid={inv("reminderDays")}
              aria-describedby={desc("reminderDays")}
              className="h-11 md:h-9"
              autoComplete="off"
            />
            {err("reminderDays")}
          </div>
        )}
      </fieldset>

      <div className="grid gap-2">
        <Label htmlFor={id("notes")}>{t("form.notes")}</Label>
        <Textarea id={id("notes")} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} disabled={pending} />
      </div>

      {error && !error.field && (
        <p role="alert" className="text-sm text-destructive">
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
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {tc("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
