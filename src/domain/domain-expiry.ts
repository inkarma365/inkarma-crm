import { isDateKey, romeDateKey } from "./rome-time.ts";

/**
 * The expiry day used everywhere (lists, reminders, badges): the LATER of the registry date
 * (`expiresAt`, as a Rome day) and the one typed by an operator (`expiresAtManual`). An operator
 * date covers registries that do not answer; once the registry shows a renewal past it, the
 * registry wins and no stale manual date keeps a renewed domain "in scadenza".
 */
export function effectiveExpiryKey(d: { expiresAt: Date | null; expiresAtManual: string | null }): string | null {
  const reg = d.expiresAt ? romeDateKey(d.expiresAt) : null;
  const man = d.expiresAtManual && isDateKey(d.expiresAtManual) ? d.expiresAtManual : null;
  if (reg && man) return reg >= man ? reg : man;
  return reg ?? man;
}
