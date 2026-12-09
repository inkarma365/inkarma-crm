import { AlertTriangle, BadgeCheck, PenLine } from "lucide-react";
import type { ReactNode } from "react";
import { addressLines, isAddressEmpty, type AddressParts } from "@/domain/address";
import { missingParts } from "@/domain/places-mapping";
import type { Translator } from "@/i18n/translate";
import type customersAddress from "@/i18n/messages/customers-address";
import { cn } from "@/lib/utils";

/**
 * Translator of the `customers-address` namespace. Passed as a prop (not a hook) because the
 * summary is also rendered from server components.
 */
export type AddressT = Translator<typeof customersAddress.it>;

/** Pill shown next to an address: icon + text, never colour alone (UX §13). */
export function AddressSourceBadge({
  state,
  id,
  className,
  t,
}: {
  state: "verificato" | "manuale" | "da_completare";
  id?: string;
  className?: string;
  t: AddressT;
}) {
  const conf = {
    verificato: { icon: BadgeCheck, text: t("badge.verified"), tone: "bg-brand/12 text-brand" },
    manuale: { icon: PenLine, text: t("badge.manual"), tone: "bg-muted text-muted-foreground" },
    da_completare: { icon: AlertTriangle, text: t("badge.toComplete"), tone: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  }[state];
  const Icon = conf.icon;
  return (
    <span
      id={id}
      className={cn("inline-flex h-6 w-fit shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap", conf.tone, className)}
    >
      <Icon className="size-3.5" aria-hidden />
      {conf.text}
    </span>
  );
}

/** "verificato" for a Places pick not rewritten by hand; "da_completare" while it misses a part (UX §2.1). */
export function addressState(parts: AddressParts): "verificato" | "manuale" | "da_completare" {
  if (parts.source !== "google" || parts.verifiedAt === null) return "manuale";
  return missingParts(parts).length ? "da_completare" : "verificato";
}

/**
 * Read-only address in two lines ("Corso della Giovecca 47/4" / "44121 Ferrara (FE)") with its
 * source badge and the courier notes. Legacy customers with only the free-text `address` show it
 * with "Da completare": a shipment needs the structured fields.
 * - `parts`: the structured address (null or empty = none);
 * - `legacyText`: `customer.address`, used only when `parts` is empty;
 * - `action`: e.g. a "Modifica" button, aligned to the right of the first line;
 * - `empty`: what to show without any address (nothing when omitted).
 */
export function AddressSummary({
  parts,
  legacyText,
  action,
  empty,
  showNotes = true,
  className,
  t,
}: {
  parts: AddressParts | null;
  legacyText?: string | null;
  action?: ReactNode;
  empty?: ReactNode;
  showNotes?: boolean;
  className?: string;
  t: AddressT;
}) {
  if (parts && !isAddressEmpty(parts)) {
    const [first, second] = addressLines(parts);
    const notes = [parts.intercom && t("summary.intercom", { value: parts.intercom }), parts.notes].filter(Boolean).join(" · ");
    return (
      <div className={cn("min-w-0", className)} data-testid="address-summary">
        <div className="flex items-start justify-between gap-3">
          <address className="min-w-0 not-italic break-words">
            <span className="block">{first || <span className="text-muted-foreground">{t("summary.noStreet")}</span>}</span>
            {second && <span className="block text-muted-foreground">{second}</span>}
          </address>
          {action}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <AddressSourceBadge state={addressState(parts)} t={t} />
          {showNotes && notes && <span className="min-w-0 text-xs break-words text-muted-foreground">{notes}</span>}
        </div>
      </div>
    );
  }
  const legacy = legacyText?.trim();
  if (legacy) {
    return (
      <div className={cn("min-w-0", className)} data-testid="address-summary">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words whitespace-pre-wrap">{legacy}</p>
          {action}
        </div>
        <AddressSourceBadge state="da_completare" className="mt-1.5" t={t} />
      </div>
    );
  }
  if (!empty && !action) return null;
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <span className="text-muted-foreground">{empty}</span>
      {action}
    </div>
  );
}
