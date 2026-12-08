import { URGENCY_OPTIONS } from "@/domain/intake";

/** The editable job fields compared by describeJobChanges. */
export type EditableJobFields = {
  title: string;
  /** Category ids (`job_category`). */
  categoryIds: string[];
  /** Service ids (`job_service`). */
  serviceIds: string[];
  urgency: string;
  description: string;
  deadline: string | null;
  domainId: string | null;
  linkedJobId: string | null;
};

const label = (opts: { key: string; label: string }[], k: string) => opts.find((o) => o.key === k)?.label ?? k;
const shown = (v: string | null | undefined) => (v && v.trim() ? v : "—");

/** "2026-12-24" → "24/12/2026" (what the timeline shows); anything else as is. */
function dayShown(v: string | null): string {
  const m = v ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : shown(v);
}

/** Turns category / service ids into labels for the timeline (an unknown id is shown as is). */
export type CatalogLabels = { category: (id: string) => string; service: (id: string) => string };

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
const list = (ids: readonly string[], name: (id: string) => string) => (ids.length ? ids.map(name).join(", ") : "—");

/**
 * Timeline lines for a project edit, in Italian: "Titolo: A → B", "Categorie: Siti web → Siti web, Marketing",
 * "Servizi: — → E-commerce",
 * "Urgenza: Normale → Urgente", "Consegna prevista: — → 24/12/2026", "Dominio: — → rossi.it",
 * "Progetto collegato: — → PRJ-2026-0001", then "Aggiornati: brief" for an edited brief (it can be
 * long). Empty when nothing changed. `codeOf` turns a linked project id into its code, `domainOf`
 * a domain id into its name.
 */
export function describeJobChanges(
  prev: EditableJobFields,
  next: EditableJobFields,
  codeOf: (id: string) => string = (id) => id,
  domainOf: (id: string) => string = (id) => id,
  labels: CatalogLabels = { category: (id) => id, service: (id) => id },
): string[] {
  const out: string[] = [];
  if (prev.title !== next.title) out.push(`Titolo: ${shown(prev.title)} → ${shown(next.title)}`);
  if (!sameSet(prev.categoryIds, next.categoryIds)) {
    out.push(`Categorie: ${list(prev.categoryIds, labels.category)} → ${list(next.categoryIds, labels.category)}`);
  }
  if (!sameSet(prev.serviceIds, next.serviceIds)) {
    out.push(`Servizi: ${list(prev.serviceIds, labels.service)} → ${list(next.serviceIds, labels.service)}`);
  }
  if (prev.urgency !== next.urgency) out.push(`Urgenza: ${label(URGENCY_OPTIONS, prev.urgency)} → ${label(URGENCY_OPTIONS, next.urgency)}`);
  if ((prev.deadline ?? null) !== (next.deadline ?? null)) out.push(`Consegna prevista: ${dayShown(prev.deadline)} → ${dayShown(next.deadline)}`);
  if ((prev.domainId ?? null) !== (next.domainId ?? null)) {
    const name = (id: string | null) => (id ? domainOf(id) : null);
    out.push(`Dominio: ${shown(name(prev.domainId))} → ${shown(name(next.domainId))}`);
  }
  if ((prev.linkedJobId ?? null) !== (next.linkedJobId ?? null)) {
    const code = (id: string | null) => (id ? codeOf(id) : null);
    out.push(`Progetto collegato: ${shown(code(prev.linkedJobId))} → ${shown(code(next.linkedJobId))}`);
  }
  if (prev.description !== next.description) out.push("Aggiornati: brief");
  return out;
}

