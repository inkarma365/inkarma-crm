"use client";

import { Building2, Loader2, MapPin, Plus, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createCustomerAction, searchCustomersAction } from "@/app/(app)/progetti/nuovo/actions";
import { AddressField, addressInputId, type AddressFieldErrors } from "@/components/address/address-field";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addressFieldErrors, emptyAddressParts, isAddressEmpty, type AddressParts } from "@/domain/address";
import type { CustomerOption, FieldErrors } from "@/domain/intake";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import customersPickers from "@/i18n/messages/customers-pickers";
import { cn } from "@/lib/utils";

/** "Ditta Srl · Mario Rossi" for companies, the name otherwise. */
export function customerTitle(c: Pick<CustomerOption, "name" | "companyName">): string {
  return c.companyName ? `${c.companyName} · ${c.name}` : c.name;
}

function contactLine(c: CustomerOption): string {
  return [c.phone, c.email].filter(Boolean).join(" · ");
}

type NewCustomer = {
  kind: "privato" | "azienda";
  name: string;
  companyName: string;
  phone: string;
  email: string;
  addressParts: AddressParts;
};

/** Guess which field the search text belongs to. */
function fromQuery(q: string): NewCustomer {
  const t = q.trim();
  const base: NewCustomer = { kind: "privato", name: "", companyName: "", phone: "", email: "", addressParts: emptyAddressParts() };
  if (t.includes("@")) return { ...base, email: t };
  if (/^[+\d][\d\s./()-]{5,}$/.test(t)) return { ...base, phone: t };
  return { ...base, name: t };
}

/**
 * Customer search (debounced server lookup) with inline "Crea nuovo «testo»".
 * Keyboard: type, ↑/↓, Enter. Reusable wherever a customer must be chosen.
 */
export function CustomerPicker({
  value,
  onChange,
  error,
}: {
  value: CustomerOption | null;
  onChange: (c: CustomerOption | null) => void;
  error?: string;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ for: string; items: CustomerOption[] }>({ for: "", items: [] });
  const [creating, setCreating] = useState<NewCustomer | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const t = useT(customersPickers);
  const q = query.trim();

  useEffect(() => {
    if (!q) return;
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const items = await searchCustomersAction(q);
        if (!stale) setFound({ for: q, items });
      } catch {
        if (!stale) setFound({ for: q, items: [] });
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  if (value) {
    return (
      <div
        data-testid="selected-customer"
        className="flex min-w-0 items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2.5"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background ring-1 ring-border">
          {value.kind === "azienda" ? <Building2 className="size-4" aria-hidden /> : <UserRound className="size-4" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{customerTitle(value)}</p>
          {contactLine(value) && <p className="truncate text-sm text-muted-foreground">{contactLine(value)}</p>}
        </div>
        <Button
          type="button"
          variant="ghost"
          className="h-11 md:h-8"
          onClick={() => {
            onChange(null);
            setQuery("");
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {t("customer.change")}
        </Button>
      </div>
    );
  }

  if (creating) {
    return (
      <NewCustomerForm
        initial={creating}
        error={error}
        onCancel={() => setCreating(null)}
        onCreated={(c) => {
          setCreating(null);
          setQuery("");
          onChange(c);
        }}
      />
    );
  }

  const items = found.for === q ? found.items : [];
  const searching = !!q && found.for !== q;
  return (
    <Field data-invalid={!!error || undefined}>
      <Command
        label={t("customer.search")}
        shouldFilter={false}
        className={cn(
          "overflow-visible rounded-lg bg-transparent p-0",
          "[&_[data-slot=command-input-wrapper]]:p-0",
          "[&_[data-slot=input-group]]:h-11! [&_[data-slot=input-group]]:border-input! [&_[data-slot=input-group]]:bg-transparent! md:[&_[data-slot=input-group]]:h-9!",
          "dark:[&_[data-slot=input-group]]:bg-input/30!",
          error && "[&_[data-slot=input-group]]:border-destructive!",
        )}
      >
        <CommandInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder={t("customer.searchPlaceholder")}
          enterKeyHint="search"
          aria-invalid={!!error || undefined}
          aria-describedby={error ? errorId : undefined}
          className="text-base md:text-sm"
        />
        {/* always in the DOM: the input's aria-controls points at it (hidden while there is no query) */}
        <CommandList className={cn("mt-1.5 rounded-lg border bg-popover p-1 shadow-sm", !q && "hidden")}>
          {q && (
            <>
            <CommandGroup className="p-0">
              {items.map((c) => (
                <CommandItem key={c.id} value={c.id} onSelect={() => onChange(c)} className="min-h-11 gap-3 py-2">
                  {c.kind === "azienda" ? <Building2 aria-hidden /> : <UserRound aria-hidden />}
                  <div className="min-w-0">
                    <p className="truncate font-medium">{customerTitle(c)}</p>
                    {contactLine(c) && <p className="truncate text-xs text-muted-foreground">{contactLine(c)}</p>}
                  </div>
                </CommandItem>
              ))}
              <CommandItem
                value="__create__"
                onSelect={() => setCreating(fromQuery(query))}
                className="min-h-11 gap-3 py-2 text-brand data-selected:text-brand"
              >
                <Plus aria-hidden className="text-brand!" />
                <span className="truncate">{t("customer.createNew", { query: q })}</span>
              </CommandItem>
            </CommandGroup>
            {searching && (
              <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground" aria-live="polite">
                <Loader2 className="size-3 animate-spin" aria-hidden /> {t("customer.searching")}
              </p>
            )}
            </>
          )}
        </CommandList>
      </Command>
      <FieldError id={errorId}>{error}</FieldError>
    </Field>
  );
}

function NewCustomerForm({
  initial,
  error,
  onCancel,
  onCreated,
}: {
  initial: NewCustomer;
  /** The intake's "no customer" error: the new customer is still unconfirmed. */
  error?: string;
  onCancel: () => void;
  onCreated: (c: CustomerOption) => void;
}) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  // optional and collapsed by default: the intake form stays short (UX §2.5)
  const [showAddress, setShowAddress] = useState(false);
  const t = useT(customersPickers);
  const tc = useT(common);
  const azienda = v.kind === "azienda";
  const addrPrefix = "nc-addr";
  const addressErrors: AddressFieldErrors = Object.fromEntries(
    Object.entries(errors)
      .filter(([k]) => k.startsWith("addressParts."))
      .map(([k, m]) => [k.slice("addressParts.".length), m]),
  );
  const set = (patch: Partial<NewCustomer>) => {
    setV((p) => ({ ...p, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };

  async function create() {
    if (pending) return;
    const addrErrors = addressFieldErrors(v.addressParts);
    if (Object.keys(addrErrors).length) {
      setShowAddress(true);
      setErrors(Object.fromEntries(Object.entries(addrErrors).map(([k, m]) => [`addressParts.${k}`, m])));
      const first = Object.keys(addrErrors)[0] as keyof AddressParts;
      requestAnimationFrame(() => document.getElementById(addressInputId(addrPrefix, first))?.focus());
      return;
    }
    setPending(true);
    try {
      const r = await createCustomerAction({
        kind: v.kind,
        name: v.name,
        companyName: azienda ? v.companyName : "",
        phone: v.phone,
        email: v.email,
        addressParts: isAddressEmpty(v.addressParts) ? null : v.addressParts,
      });
      if (r.ok) onCreated(r.customer);
      else setErrors(r.fieldErrors);
    } catch {
      setErrors({ form: t("customer.createFailed") });
    } finally {
      setPending(false);
    }
  }

  // Inside the intake <form>: Enter in a text field creates the customer. Enter on a
  // button (Annulla, Privato/Azienda) keeps its own meaning.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // keys from portaled popups (the country Select) bubble here through React: not ours
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      void create();
    }
    if (e.key === "Escape") onCancel();
  };

  const field = (
    key: "name" | "companyName" | "phone" | "email",
    label: string,
    props: React.ComponentProps<typeof Input> = {},
  ) => (
    <Field data-invalid={!!errors[key] || undefined}>
      <FieldLabel htmlFor={`nc-${key}`}>{label}</FieldLabel>
      <Input
        id={`nc-${key}`}
        value={v[key]}
        onChange={(e) => set({ [key]: e.target.value })}
        aria-invalid={!!errors[key] || undefined}
        className="h-11 md:h-9"
        enterKeyHint="done" // Enter creates the customer
        {...props}
      />
      <FieldError>{errors[key]}</FieldError>
    </Field>
  );

  return (
    <div
      role="group"
      aria-label={t("customer.newGroup")}
      onKeyDown={onKeyDown}
      data-invalid={!!error || undefined}
      className="rounded-lg border bg-muted/20 p-3 data-[invalid=true]:border-destructive md:p-4"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="font-medium">{t("customer.newGroup")}</p>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={v.kind}
          onValueChange={(k) => k && set({ kind: k as NewCustomer["kind"] })}
          aria-label={t("customer.typeAria")}
        >
          <ToggleGroupItem value="privato" className="h-11 px-3 md:h-8">
            {t("customer.privato")}
          </ToggleGroupItem>
          <ToggleGroupItem value="azienda" className="h-11 px-3 md:h-8">
            {t("customer.azienda")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {error && <FieldError className="-mt-2 mb-4">{t("customer.completeFirst")}</FieldError>}
      <FieldGroup className="gap-4">
        {azienda && field("companyName", t("customer.companyName"), { autoComplete: "organization", autoFocus: true })}
        {field("name", azienda ? t("customer.contactPerson") : t("customer.fullName"), { autoComplete: "name", autoFocus: !azienda && !initial.name })}
        <div className="grid gap-4 md:grid-cols-2">
          {field("phone", t("customer.phone"), { type: "tel", inputMode: "tel", autoComplete: "tel" })}
          {field("email", t("customer.email"), { type: "email", inputMode: "email", autoComplete: "email" })}
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{t("customer.phoneOrEmail")}</p>
        {showAddress ? (
          <AddressField
            idPrefix={addrPrefix}
            label={t("customer.address")}
            value={v.addressParts}
            onChange={(addressParts) => {
              setV((p) => ({ ...p, addressParts }));
              if (Object.keys(addressErrors).length) {
                setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("addressParts."))));
              }
            }}
            errors={addressErrors}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="-ml-2 h-11 w-fit text-muted-foreground md:h-8"
            aria-expanded={false}
            onClick={() => {
              setShowAddress(true);
              requestAnimationFrame(() => document.getElementById(addressInputId(addrPrefix, "street"))?.focus());
            }}
          >
            <MapPin aria-hidden />
            {t("customer.addAddress")}
          </Button>
        )}
        {errors.form && <FieldError>{errors.form}</FieldError>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={onCancel}>
            {tc("cancel")}
          </Button>
          <Button type="button" className="h-11 md:h-9" onClick={create} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {t("customer.create")}
          </Button>
        </div>
      </FieldGroup>
    </div>
  );
}
