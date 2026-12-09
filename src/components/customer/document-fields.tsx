"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import customersDocuments from "@/i18n/messages/customers-documents";
import { CATEGORIES, hasAmount, hasStatus, STATUSES, type DocCategory, type DocQuoteStatus } from "./document-labels";

export type DocumentFormValues = {
  category: DocCategory;
  title: string;
  docDate: string;
  amount: string;
  quoteStatus: DocQuoteStatus;
  notes: string;
};

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:h-9";

/** Metadata fields shared by "Carica documento" and "Modifica documento". */
export function DocumentFields({
  value,
  onChange,
  disabled,
  titleError,
}: {
  value: DocumentFormValues;
  onChange: (v: DocumentFormValues) => void;
  disabled: boolean;
  titleError?: boolean;
}) {
  const uid = useId();
  const t = useT(customersDocuments);
  const tl = useT(labels);
  const set =<K extends keyof DocumentFormValues>(k: K, v: DocumentFormValues[K]) => onChange({ ...value, [k]: v });
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={`${uid}-cat`}>{t("fields.category")}</Label>
          <select id={`${uid}-cat`} className={selectClass} value={value.category} onChange={(e) => set("category", e.target.value as DocCategory)} disabled={disabled}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {tl(`documents.category.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${uid}-date`}>{t("fields.date")}</Label>
          <Input id={`${uid}-date`} type="date" value={value.docDate} onChange={(e) => set("docDate", e.target.value)} className="h-11 md:h-9" disabled={disabled} />
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-title`}>{t("fields.title")}</Label>
        <Input
          id={`${uid}-title`}
          value={value.title}
          onChange={(e) => set("title", e.target.value)}
          maxLength={200}
          aria-invalid={titleError || undefined}
          className="h-11 md:h-9"
          disabled={disabled}
        />
      </div>
      {(hasAmount(value.category) || hasStatus(value.category)) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {hasAmount(value.category) && (
            <div className="grid gap-2">
              <Label htmlFor={`${uid}-amount`}>{t("fields.amount")}</Label>
              <Input
                id={`${uid}-amount`}
                value={value.amount}
                onChange={(e) => set("amount", e.target.value)}
                inputMode="decimal"
                placeholder={t("fields.amountPlaceholder")}
                className="h-11 md:h-9"
                disabled={disabled}
              />
            </div>
          )}
          {hasStatus(value.category) && (
            <div className="grid gap-2">
              <Label htmlFor={`${uid}-status`}>{t("fields.status")}</Label>
              <select id={`${uid}-status`} className={selectClass} value={value.quoteStatus} onChange={(e) => set("quoteStatus", e.target.value as DocQuoteStatus)} disabled={disabled}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {tl(`documents.status.${s}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-notes`}>{t("fields.notes")}</Label>
        <Textarea id={`${uid}-notes`} rows={3} value={value.notes} onChange={(e) => set("notes", e.target.value)} maxLength={2000} disabled={disabled} />
      </div>
    </>
  );
}
