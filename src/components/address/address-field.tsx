"use client";

import { Info, Pencil } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { localizeMessage } from "@/i18n/zod";
import { addressFieldErrors, isAddressEmpty, provinceCode, type AddressParts } from "@/domain/address";
import { missingParts, type RequiredPart } from "@/domain/places-mapping";
import { useLocale, useT } from "@/i18n/client";
import customersAddress from "@/i18n/messages/customers-address";
import { cn } from "@/lib/utils";
import { AddressSourceBadge, AddressSummary, addressState } from "./address-summary";
import { usePlacesSuggest, type AddressSuggestProvider } from "./places-suggest";
import { StreetCombobox, type AddressSuggestion } from "./street-combobox";

export type AddressFieldErrors = Partial<Record<keyof AddressParts, string>>;

export type { AddressSuggestProvider, AddressSuggestion };

/** Changing these after a Places pick turns the address into "Inserito a mano" (UX §2.1). */
const LOCATING_KEYS: (keyof AddressParts)[] = ["street", "postalCode", "city", "province", "country"];

const COUNTRIES = ["IT", "SM", "VA", "CH", "AT", "FR", "DE", "ES", "PT", "BE", "NL", "LU", "SI", "HR", "GB"];

function countryLabel(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** DOM id of a part's input, to focus the first invalid one from the parent form. */
export function addressInputId(idPrefix: string, key: keyof AddressParts): string {
  return `${idPrefix}-${key === "kmNumber" ? "number" : key}`;
}

/** "47", "km 12" (road kilometre) or "". */
function numberText(p: AddressParts): string {
  if (p.number !== null) return p.number;
  return p.kmNumber ? `km ${p.kmNumber}` : "";
}

/**
 * Structured address (UX §2): Via + Civico, CAP + Città + Provincia (sigla, a long name becomes
 * its code on blur) + Nazione, and the courier notes, always visible.
 * - With Places configured (or an explicit `suggest`) "Via" is a combobox: a pick fills the fields
 *   (source "google"); a complete one collapses as "Verificato", an incomplete one keeps the fields
 *   open on the first missing one. Without it, plain manual entry and no request at all.
 * - A complete, valid address starts collapsed as a two-line summary with "Modifica";
 *   an empty, invalid or legacy one starts with the fields open.
 * - Format errors (CAP of 5 digits, province code, lengths) show on blur with the shared zod
 *   schema; `errors` from the server win. Completeness is not checked here: the address is
 *   optional for a customer and required only when shipping.
 * - `legacyText`: the free-text address of a customer created before shipping ("Da completare").
 */
export function AddressField({
  value,
  onChange,
  label: labelProp,
  idPrefix: idPrefixProp,
  errors,
  disabled,
  legacyText,
  suggest,
  className,
}: {
  value: AddressParts;
  onChange: (next: AddressParts) => void;
  label?: string;
  /** Prefix of the input ids (see `addressInputId`); generated when omitted. */
  idPrefix?: string;
  errors?: AddressFieldErrors;
  disabled?: boolean;
  legacyText?: string | null;
  suggest?: AddressSuggestProvider;
  className?: string;
}) {
  const t = useT(customersAddress);
  const locale = useLocale();
  const label = labelProp ?? t("label");
  const uid = useId();
  const idPrefix = idPrefixProp ?? `addr${uid.replace(/[^a-zA-Z0-9]/g, "")}`;
  const id = (k: keyof AddressParts) => addressInputId(idPrefix, k);
  const [editing, setEditing] = useState(() => isAddressEmpty(value) || Object.keys(addressFieldErrors(value)).length > 0);
  const [blurErrors, setBlurErrors] = useState<AddressFieldErrors>({});
  const streetRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const places = usePlacesSuggest();
  const provider = suggest ?? places;
  const hasServerErrors = !!errors && Object.values(errors).some(Boolean);
  const open = editing || hasServerErrors;
  const empty = isAddressEmpty(value);
  const legacy = empty && legacyText?.trim() ? legacyText.trim() : null;
  const badgeId = `${idPrefix}-badge`;
  const countries = useMemo(() => (COUNTRIES.includes(value.country) ? COUNTRIES : [value.country, ...COUNTRIES]), [value.country]);

  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  });

  function set(patch: Partial<AddressParts>) {
    const next = { ...value, ...patch };
    if (value.source === "google" && LOCATING_KEYS.some((k) => k in patch && patch[k] !== value[k])) {
      Object.assign(next, { source: "manuale", placeId: null, verifiedAt: null } satisfies Partial<AddressParts>);
    }
    onChange(next);
    const keys = Object.keys(patch) as (keyof AddressParts)[];
    if (keys.some((k) => blurErrors[k])) setBlurErrors((e) => ({ ...e, ...Object.fromEntries(keys.map((k) => [k, undefined])) }));
  }

  /** A suggestion was picked: its fields replace the address, the courier notes stay. */
  function pick(found: AddressParts) {
    // the details answer may arrive after the operator typed in the notes: keep the latest ones
    const now = latest.current;
    const next = { ...found, intercom: now.intercom, notes: now.notes };
    latest.current = next;
    onChange(next);
    const missing = missingParts(next);
    const invalid = addressFieldErrors(next);
    const messages: Record<RequiredPart, string> = {
      street: t("pick.street"),
      number: t("pick.number"),
      postalCode: t("pick.postalCode"),
      city: t("pick.city"),
      province: t("pick.province"),
    };
    setBlurErrors({ ...Object.fromEntries(missing.map((k) => [k, messages[k]])), ...invalid });
    const first = missing[0] ?? (Object.keys(invalid)[0] as keyof AddressParts | undefined);
    setEditing(!!first);
    requestAnimationFrame(() => (first ? document.getElementById(id(first)) : editRef.current)?.focus());
  }

  function validateOnBlur(key: keyof AddressParts, v: AddressParts = value) {
    const msg = addressFieldErrors(v)[key];
    setBlurErrors((e) => (e[key] === msg ? e : { ...e, [key]: msg }));
  }

  function onNumberChange(raw: string) {
    const km = /^km\s*(\d+)$/i.exec(raw.trim());
    if (km) set({ number: null, kmNumber: km[1] });
    else set({ number: raw === "" ? null : raw, kmNumber: null });
  }

  function onProvinceBlur() {
    const raw = value.province.trim();
    const code = provinceCode(raw) ?? (/^[a-z]{2}$/i.test(raw) ? raw.toUpperCase() : null);
    const next = code && code !== value.province ? { ...value, province: code } : value;
    if (next !== value) set({ province: next.province });
    validateOnBlur("province", next);
  }

  const err = (k: keyof AddressParts) => {
    const message = errors?.[k] ?? blurErrors[k];
    return message && localizeMessage(message, locale);
  };
  const numberErr = err("number") ?? err("kmNumber");

  const text = (
    k: "street" | "postalCode" | "city" | "province",
    labelNode: React.ReactNode,
    cls: string,
    extra: React.ComponentProps<typeof Input> = {},
  ) => {
    const shared: React.ComponentProps<typeof Input> = {
      id: id(k),
      value: value[k],
      "aria-invalid": !!err(k) || undefined,
      "aria-describedby": err(k) ? `${id(k)}-error` : undefined,
      className: "h-11 md:h-9",
      autoComplete: "off",
      disabled,
      ...extra,
    };
    return (
      <div className={cn("grid min-w-0 content-start gap-1.5", cls)} data-invalid={!!err(k) || undefined}>
        <Label htmlFor={id(k)} className="text-xs font-normal text-muted-foreground">
          {labelNode}
        </Label>
        {k === "street" && provider ? (
          <StreetCombobox {...shared} ref={streetRef} suggest={provider} onType={(v) => set({ street: v })} onPick={pick} onBlur={() => validateOnBlur(k)} />
        ) : (
          <Input ref={k === "street" ? streetRef : undefined} onChange={(e) => set({ [k]: e.target.value })} onBlur={() => validateOnBlur(k)} {...shared} />
        )}
        {err(k) && (
          <FieldError id={`${id(k)}-error`} className="text-xs">
            {err(k)}
          </FieldError>
        )}
      </div>
    );
  };

  const notesField = (
    <div className="grid min-w-0 gap-1.5" data-invalid={!!err("notes") || undefined}>
      <Label htmlFor={id("notes")} className="text-xs font-normal text-muted-foreground">
        {t("field.notes")}
      </Label>
      <Input
        id={id("notes")}
        value={value.notes ?? ""}
        onChange={(e) => set({ notes: e.target.value === "" ? null : e.target.value })}
        onBlur={() => validateOnBlur("notes")}
        placeholder={t("field.notesPlaceholder")}
        aria-invalid={!!err("notes") || undefined}
        aria-describedby={err("notes") ? `${id("notes")}-error` : undefined}
        className="h-11 md:h-9"
        autoComplete="off"
        disabled={disabled}
      />
      {err("notes") && (
        <FieldError id={`${id("notes")}-error`} className="text-xs">
          {err("notes")}
        </FieldError>
      )}
    </div>
  );

  if (!open) {
    return (
      <div className={cn("grid gap-3", className)} data-suggest={provider ? "on" : "off"}>
        <div className="grid gap-2">
          <p className="text-sm leading-snug font-medium" id={`${idPrefix}-label`}>
            {label}
          </p>
          <div className="rounded-lg border bg-muted/30 px-3 py-2.5 text-sm" role="group" aria-labelledby={`${idPrefix}-label`}>
            <AddressSummary
              parts={value}
              showNotes={false}
              t={t}
              action={
                <Button
                  ref={editRef}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-my-1 -mr-2 h-11 shrink-0 text-brand hover:text-brand md:h-8"
                  aria-expanded={false}
                  aria-label={t("edit.ariaLabel", { label: label.toLowerCase() })}
                  disabled={disabled}
                  onClick={() => {
                    setEditing(true);
                    requestAnimationFrame(() => streetRef.current?.focus());
                  }}
                >
                  <Pencil aria-hidden />
                  {t("edit.button")}
                </Button>
              }
            />
          </div>
        </div>
        {notesField}
      </div>
    );
  }

  return (
    <fieldset
      className={cn("relative min-w-0 space-y-3", className)}
      aria-describedby={!empty ? badgeId : undefined}
      disabled={disabled}
      data-suggest={provider ? "on" : "off"}
    >
      <legend className="flex min-h-6 items-center pr-36 text-sm leading-snug font-medium">{label}</legend>
      {!empty && <AddressSourceBadge id={badgeId} state={addressState(value)} className="absolute top-0 right-0 m-0!" t={t} />}
      {legacy && (
        <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
          <p className="min-w-0 break-words">{t("field.legacy", { text: legacy })}</p>
        </div>
      )}
      <div className="grid grid-cols-12 gap-x-3 gap-y-3">
        {text("street", t("field.street"), "col-span-8 md:col-span-9", { placeholder: t("field.streetPlaceholder"), enterKeyHint: "next" })}
        <div className="col-span-4 grid min-w-0 content-start gap-1.5 md:col-span-3" data-invalid={!!numberErr || undefined}>
          <Label htmlFor={id("number")} className="text-xs font-normal text-muted-foreground">
            {t("field.number")}
          </Label>
          <Input
            id={id("number")}
            value={numberText(value)}
            onChange={(e) => onNumberChange(e.target.value)}
            onBlur={() => validateOnBlur(value.kmNumber ? "kmNumber" : "number")}
            placeholder="47"
            aria-invalid={!!numberErr || undefined}
            aria-describedby={numberErr ? `${id("number")}-error` : undefined}
            className="h-11 md:h-9"
            autoComplete="off"
            enterKeyHint="next"
          />
          {numberErr && (
            <FieldError id={`${id("number")}-error`} className="text-xs">
              {numberErr}
            </FieldError>
          )}
        </div>
        {text("postalCode", t("field.postalCode"), "col-span-4 md:col-span-3", { inputMode: "numeric", placeholder: "44121", enterKeyHint: "next" })}
        {text("city", t("field.city"), "col-span-5 md:col-span-4", { enterKeyHint: "next" })}
        {text(
          "province",
          <>
            <span aria-hidden>{t("field.provinceShort")}</span>
            <span className="sr-only">{t("field.province")}</span>
          </>,
          "col-span-3 md:col-span-2",
          { placeholder: "FE", autoCapitalize: "characters", onBlur: onProvinceBlur, className: "h-11 uppercase placeholder:normal-case md:h-9" },
        )}
        <div className="col-span-12 grid min-w-0 content-start gap-1.5 md:col-span-3">
          <Label htmlFor={id("country")} className="text-xs font-normal text-muted-foreground">
            {t("field.country")}
          </Label>
          <Select value={value.country || "IT"} onValueChange={(c) => set({ country: c })} disabled={disabled}>
            <SelectTrigger id={id("country")} className="h-11! w-full min-w-0 md:h-9!">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {countries.map((c) => (
                <SelectItem key={c} value={c}>
                  {countryLabel(c, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {err("country") && <FieldError className="text-xs">{err("country")}</FieldError>}
        </div>
      </div>
      {notesField}
    </fieldset>
  );
}
