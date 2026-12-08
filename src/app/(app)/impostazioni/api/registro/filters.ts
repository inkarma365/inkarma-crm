import { AUDIT_STATUS_FILTERS, type AuditFilters, type AuditStatusFilter } from "@/server/api/admin";

type Params = { get(name: string): string | null };

const first = (v: string | null) => (v ?? "").trim().slice(0, 100) || undefined;

/** Query-string filters (`chiave`, `stato`, `operazione`, `dal`, `al`) of the audit page and its CSV export. */
export function auditFiltersFrom(p: Params): AuditFilters {
  const status = first(p.get("stato"));
  return {
    keyId: first(p.get("chiave")),
    status: (AUDIT_STATUS_FILTERS as readonly string[]).includes(status ?? "") ? (status as AuditStatusFilter) : undefined,
    operation: first(p.get("operazione")),
    from: first(p.get("dal")),
    to: first(p.get("al")),
  };
}
