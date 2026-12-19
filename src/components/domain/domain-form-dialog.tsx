"use client";

import { Loader2, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { saveDomainAction, type DomainFormField, type DomainFormPayload } from "@/app/(app)/domini/actions";
import { CustomerPicker } from "@/components/intake/customer-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { CustomerOption } from "@/domain/intake";
import { useT } from "@/i18n/client";
import calendarDomain from "@/i18n/messages/calendar-domain";
import common from "@/i18n/messages/common";

/** The domain as the form edits it (plain data from the server; the price is already text). */
export type EditableDomain = {
  id: string;
  /** Display (Unicode) form. */
  name: string;
  /** null: a domain without customer. */
  customer: CustomerOption | null;
  managedByUs: boolean;
  renewalPrice: string;
  reminderEnabled: boolean;
  expiresAtManual: string;
  monitorEnabled: boolean;
  monitorUrl: string;
  notes: string;
};

type Form = Omit<DomainFormPayload, "customerId"> & { customer: CustomerOption | null };

const blank = (customer: CustomerOption | null): Form => ({
  name: "",
  customer,
  managedByUs: true,
  renewalPrice: "",
  reminderEnabled: true,
  expiresAtManual: "",
  monitorEnabled: true,
  monitorUrl: "",
  notes: "",
});

/**
 * "Nuovo dominio" / "Modifica dominio". The customer is optional: without one the domain is only
 * monitored and the reminder switch is off and disabled (the server forces it off too). The
 * switch keeps its own value meanwhile, so picking a customer again shows it as it was.
 * `fixedCustomer`: on the customer page the customer is already chosen and the picker is hidden. A new domain is read (WHOIS, DNS, site) in the
 * background by the action; from the domains list we then open its page.
 */
export function DomainFormDialog({
  domain,
  fixedCustomer,
  trigger,
}: {
  domain?: EditableDomain;
  fixedCustomer?: CustomerOption;
  /** Replaces the default button. */
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  const t = useT(calendarDomain);
  const tc = useT(common);
  const edit = !!domain;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1); // a fresh form from the current data at every opening
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant={edit || fixedCustomer ? "outline" : "default"} className="h-11 md:h-9">
            {edit ? <Pencil aria-hidden /> : <Plus aria-hidden />}
            {edit ? tc("edit") : fixedCustomer ? t("form.addOnCustomer") : t("form.newDomain")}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DomainForm key={gen} domain={domain} fixedCustomer={fixedCustomer} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DomainForm({ domain, fixedCustomer, onDone }: { domain?: EditableDomain; fixedCustomer?: CustomerOption; onDone: () => void }) {
  const router = useRouter();
  const t = useT(calendarDomain);
  const tc = useT(common);
  const [f, setF] = useState<Form>(() => (domain ? { ...domain } : blank(fixedCustomer ?? null)));
  const [error, setError] = useState<{ field: DomainFormField | null; message: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (error && (error.field === k || (k === "customer" && error.field === "customerId"))) setError(null);
  };
  const invalid = (k: DomainFormField) => (error?.field === k ? true : undefined);
  const describedBy = (k: DomainFormField) => (error?.field === k ? id("error") : undefined);
  const fieldError = (k: DomainFormField) =>
    error?.field === k && (
      <p id={id("error")} role="alert" className="text-sm text-destructive">
        {error.message}
      </p>
    );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { customer, ...rest } = f;
    start(async () => {
      const r = await saveDomainAction(domain?.id ?? null, {
        ...rest,
        customerId: customer?.id ?? "",
        reminderEnabled: !!customer && rest.reminderEnabled,
      });
      if (!r.ok) {
        setError({ field: r.field, message: r.error });
        if (r.field) document.getElementById(id(r.field))?.focus();
        return;
      }
      toast.success(domain ? t("form.updated") : t("form.saved"));
      onDone();
      if (!domain && !fixedCustomer) router.push(`/domini/${r.id}`);
    });
  }

  const switchRow = (
    k: "managedByUs" | "reminderEnabled" | "monitorEnabled",
    label: string,
    hint?: string,
    /** Shown off and not clickable (the reminder without a customer). */
    locked = false,
  ) => (
    <div className="flex items-start gap-3">
      <Switch id={id(k)} checked={f[k] && !locked} onCheckedChange={(v) => set(k, v)} disabled={pending || locked} className="mt-0.5" />
      <div className={locked ? "grid gap-0.5 opacity-60" : "grid gap-0.5"}>
        <Label htmlFor={id(k)} className={locked ? "min-h-6" : "min-h-6 cursor-pointer"}>
          {label}
        </Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{domain ? t("form.titleEdit") : t("form.titleNew")}</DialogTitle>
        <DialogDescription>{domain ? t("form.descEdit") : t("form.descNew")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={id("name")}>{t("form.name")}</Label>
        <Input
          id={id("name")}
          value={f.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="esempio.it"
          aria-invalid={invalid("name")}
          aria-describedby={describedBy("name")}
          className="h-11 md:h-9"
          disabled={pending}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
        />
        {fieldError("name")}
      </div>

      {!fixedCustomer && (
        <div className="grid gap-2" id={id("customerId")} tabIndex={-1}>
          <Label>{t("form.customer")}</Label>
          <CustomerPicker value={f.customer} onChange={(c) => set("customer", c)} error={error?.field === "customerId" ? error.message : undefined} />
          <p className="text-xs text-muted-foreground">{t("form.customerHint")}</p>
        </div>
      )}

      <div className="grid gap-3 rounded-lg border p-3">
        {switchRow("managedByUs", t("form.managed"), t("form.managedHint"))}
        {f.managedByUs && (
          <>
            <div className="grid gap-2">
              <Label htmlFor={id("renewalPrice")}>{t("form.renewalPrice")}</Label>
              <Input
                id={id("renewalPrice")}
                value={f.renewalPrice}
                onChange={(e) => set("renewalPrice", e.target.value)}
                placeholder="15,00"
                inputMode="decimal"
                aria-invalid={invalid("renewalPrice")}
                aria-describedby={describedBy("renewalPrice")}
                className="h-11 md:h-9"
                disabled={pending}
              />
              {fieldError("renewalPrice")}
            </div>
            {f.customer
              ? switchRow("reminderEnabled", t("form.reminder"), t("form.reminderHint"))
              : switchRow("reminderEnabled", t("form.reminder"), t("form.reminderNeedsCustomer"), true)}
          </>
        )}
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("expiresAtManual")}>{t("form.expiresManual")}</Label>
        <Input
          id={id("expiresAtManual")}
          type="date"
          value={f.expiresAtManual}
          onChange={(e) => set("expiresAtManual", e.target.value)}
          aria-invalid={invalid("expiresAtManual")}
          aria-describedby={describedBy("expiresAtManual")}
          className="h-11 md:h-9"
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">{t("form.expiresManualHint")}</p>
        {fieldError("expiresAtManual")}
      </div>

      <div className="grid gap-3 rounded-lg border p-3">
        {switchRow("monitorEnabled", t("form.monitor"), t("form.monitorHint"))}
        {f.monitorEnabled && (
          <div className="grid gap-2">
            <Label htmlFor={id("monitorUrl")}>{t("form.monitorUrl")}</Label>
            <Input
              id={id("monitorUrl")}
              value={f.monitorUrl}
              onChange={(e) => set("monitorUrl", e.target.value)}
              placeholder={`https://${f.name.trim() || t("form.slot")}/`}
              inputMode="url"
              aria-invalid={invalid("monitorUrl")}
              aria-describedby={describedBy("monitorUrl")}
              className="h-11 md:h-9"
              disabled={pending}
              autoCapitalize="off"
              spellCheck={false}
            />
            <p className="text-xs text-muted-foreground">{t("form.monitorUrlHint")}</p>
            {fieldError("monitorUrl")}
          </div>
        )}
      </div>

      <div className="grid gap-2">
        <Label htmlFor={id("notes")}>{t("form.notes")}</Label>
        <Textarea id={id("notes")} rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} aria-invalid={invalid("notes")} disabled={pending} />
        {fieldError("notes")}
      </div>

      {error && (!error.field || error.field === "customerId") && !(error.field === "customerId" && !fixedCustomer) && (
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
