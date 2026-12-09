"use client";

import { Building2, Loader2, Pencil, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { updateCustomerAction, type CustomerFormField } from "@/app/(app)/clienti/[id]/actions";
import { createCustomerAction } from "@/app/(app)/clienti/actions";
import { AddressField, addressInputId, type AddressFieldErrors } from "@/components/address/address-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addressFieldErrors, emptyAddressParts, type AddressParts } from "@/domain/address";
import { customerFormPayload, type CustomerFormValues } from "@/domain/customer-form";
import { useFormat, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import customersEdit from "@/i18n/messages/customers-edit";
import { cn } from "@/lib/utils";

/** The customer as the dialog edits it (plain data from the server). */
export type EditableCustomer = {
  id: string;
  kind: "privato" | "azienda";
  name: string;
  companyName: string | null;
  taxCode: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  addressParts: AddressParts | null;
  notes: string | null;
  privacyAcceptedAt: Date | null;
};

type Form = CustomerFormValues;

const toForm = (c: EditableCustomer | null): Form =>
  c ? fromCustomer(c) : { kind: "privato", name: "", companyName: "", taxCode: "", phone: "", email: "", address: "", addressParts: emptyAddressParts(), notes: "", privacyAccepted: false };

const fromCustomer = (c: EditableCustomer): Form => ({
  kind: c.kind,
  name: c.name,
  companyName: c.companyName ?? "",
  taxCode: c.taxCode ?? "",
  phone: c.phone ?? "",
  email: c.email ?? "",
  // the free text only for a legacy customer: with a structured address it is derived on the server
  address: c.addressParts ? "" : (c.address ?? ""),
  addressParts: c.addressParts ?? emptyAddressParts(),
  notes: c.notes ?? "",
  privacyAccepted: !!c.privacyAcceptedAt,
});

/**
 * "Modifica cliente": a dialog with every customer field and the privacy consent. Used on the
 * customer page and in the job header (`compact`: a small text button). Changing email or phone
 * takes effect from the next message.
 */
export function CustomerEditDialog({ customer, compact = false }: { customer: EditableCustomer; compact?: boolean }) {
  const t = useT(customersEdit);
  const tc = useT(common);
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1); // a fresh form from the current data at every opening
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        {compact ? (
          <Button variant="ghost" size="sm" className="-ml-2 h-11 text-muted-foreground md:h-7">
            <Pencil aria-hidden />
            {t("editCompact")}
          </Button>
        ) : (
          <Button variant="outline" className="h-11 md:h-9">
            <Pencil aria-hidden />
            {tc("edit")}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <CustomerForm key={gen} customer={customer} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** `customer` null = "Nuovo cliente" (creation, then the new customer's page opens). */
export function CustomerForm({ customer, onDone }: { customer: EditableCustomer | null; onDone: () => void }) {
  const router = useRouter();
  const t = useT(customersEdit);
  const tc = useT(common);
  const fmt = useFormat();
  // the consent as it was when the dialog opened: a page refresh meanwhile must not turn the
  // untouched checkbox into a change (fix N-2)
  const [opened] = useState(() => customer?.privacyAcceptedAt ?? null);
  const [f, setF] = useState<Form>(() => toForm(customer));
  const [error, setError] = useState<{ field: CustomerFormField | null; message: string } | null>(null);
  const [addressErrors, setAddressErrors] = useState<AddressFieldErrors>({});
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (error?.field === k) setError(null);
  };
  const azienda = f.kind === "azienda";
  const invalid = (k: CustomerFormField) => (error?.field === k ? true : undefined);
  const describedBy = (k: CustomerFormField) => (error?.field === k ? id("error") : undefined);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const addrErrors = addressFieldErrors(f.addressParts);
    const firstAddr = Object.keys(addrErrors)[0] as keyof AddressParts | undefined;
    setAddressErrors(addrErrors);
    if (firstAddr) {
      document.getElementById(addressInputId(id("addr"), firstAddr))?.focus();
      return;
    }
    start(async () => {
      const payload = customerFormPayload(f, !!opened);
      const r = customer ? await updateCustomerAction(customer.id, payload) : await createCustomerAction(payload);
      if (!r.ok) {
        if (r.field === "addressParts") {
          const k = r.addressField ?? "street";
          setAddressErrors({ [k]: r.error });
          requestAnimationFrame(() => document.getElementById(addressInputId(id("addr"), k))?.focus());
          return;
        }
        setError({ field: r.field, message: r.error });
        if (r.field) document.getElementById(id(r.field))?.focus();
        else router.refresh(); // e.g. removed meanwhile: show the current state
        return;
      }
      if (!customer && "id" in r) {
        toast.success(t("created"));
        onDone();
        router.push(`/clienti/${r.id}`);
        return;
      }
      toast.success(t("updated"));
      onDone(); // the action's revalidatePath already refreshes this page
    });
  }

  const fieldError = (k: CustomerFormField) =>
    error?.field === k && (
      <p id={id("error")} role="alert" className="text-sm text-destructive">
        {error.message}
      </p>
    );

  const text = (k: "name" | "companyName" | "taxCode" | "phone" | "email", label: string, extra: React.ComponentProps<typeof Input> = {}) => (
    <div className="grid gap-2">
      <Label htmlFor={id(k)}>{label}</Label>
      <Input
        id={id(k)}
        value={f[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={invalid(k)}
        aria-describedby={describedBy(k)}
        className="h-11 md:h-9"
        disabled={pending}
        enterKeyHint="done" // Enter saves the form
        {...extra}
      />
      {fieldError(k)}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{customer ? t("editTitle") : t("newTitle")}</DialogTitle>
        <DialogDescription>{customer ? t("descriptionEdit") : t("descriptionNew")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label id={id("kind-label")}>{t("kind")}</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={f.kind}
          onValueChange={(v) => v && set("kind", v as Form["kind"])}
          aria-labelledby={id("kind-label")}
          className="w-full"
          disabled={pending}
        >
          <ToggleGroupItem value="privato" className="h-11 flex-1 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
            <User aria-hidden />
            {t("private")}
          </ToggleGroupItem>
          <ToggleGroupItem value="azienda" className="h-11 flex-1 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
            <Building2 aria-hidden />
            {t("company")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {azienda && text("companyName", t("companyName"), { autoComplete: "organization" })}
      {text("name", azienda ? t("contactPerson") : t("fullName"), { autoComplete: "name" })}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("phone", t("phone"), { type: "tel", inputMode: "tel", autoComplete: "tel" })}
        {text("email", t("email"), { type: "email", inputMode: "email", autoComplete: "email" })}
      </div>
      {text("taxCode", azienda ? t("taxCodeCompany") : t("taxCodePrivate"), { autoComplete: "off", className: "h-11 font-mono uppercase placeholder:font-sans md:h-9" })}
      <AddressField
        idPrefix={id("addr")}
        value={f.addressParts}
        onChange={(p) => {
          set("addressParts", p);
          if (Object.keys(addressErrors).length) setAddressErrors({});
        }}
        errors={addressErrors}
        legacyText={f.address}
        disabled={pending}
      />
      <div className="grid gap-2">
        <Label htmlFor={id("notes")}>{t("notes")}</Label>
        <Textarea id={id("notes")} rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} disabled={pending} />
      </div>

      <div className={cn("rounded-lg border p-3", f.privacyAccepted && "border-emerald-600/30 bg-emerald-500/5")}>
        <div className="flex min-h-11 items-center gap-3 md:min-h-0">
          <Checkbox
            id={id("privacyAccepted")}
            checked={f.privacyAccepted}
            onCheckedChange={(v) => set("privacyAccepted", v === true)}
            disabled={pending}
            className="size-5"
          />
          <Label htmlFor={id("privacyAccepted")} className="flex-1 cursor-pointer font-normal">
            {t("privacy.label")}
          </Label>
        </div>
        <p className="mt-1 pl-8 text-xs text-muted-foreground">
          {f.privacyAccepted
            ? opened
              ? t("privacy.acquiredOn", { date: fmt.date(opened) })
              : t("privacy.willRecordToday")
            : opened
              ? t("privacy.willRevoke")
              : t("privacy.recordedWithProject")}
        </p>
      </div>

      {error && !error.field && (
        <p id={id("error")} role="alert" className="text-sm text-destructive">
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
          {customer ? tc("save") : t("create")}
        </Button>
      </DialogFooter>
    </form>
  );
}
