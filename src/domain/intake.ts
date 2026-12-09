import { addressPartsSchema, type AddressParts } from "./address";
import { projectHref } from "./paths";
import { isDateKey } from "./rome-time";
import { vmsg } from "../i18n/zod.ts";
import domainMsg from "../i18n/messages/server-domain.ts";

/** Pure state, validation and (de)serialization for the "Nuovo progetto" form. */

export type Urgency = "standard" | "priorita" | "emergenza";
export type IntakeAfter = "open" | "print" | "sign";
/** Field path ("customerId", "title", …) → Italian message. */
export type FieldErrors = Record<string, string>;

/** Keys are stored; labels are what people read (Normale / Alta / Urgente). */
// i18n: data (the form shows t(`urgency.${key}`) from the customers-intake catalog)
export const URGENCY_OPTIONS: { key: Urgency; label: string }[] = [
  { key: "standard", label: "Normale" },
  { key: "priorita", label: "Alta" },
  { key: "emergenza", label: "Urgente" },
];

export const TITLE_MAX = 120;
export const DESCRIPTION_MIN = 3;
export const DESCRIPTION_MAX = 5000;

export const MSG = {
  customer: vmsg(domainMsg, "intake.customer"),
  title: vmsg(domainMsg, "intake.title"),
  titleLong: vmsg(domainMsg, "intake.titleLong", { max: TITLE_MAX }),
  categories: vmsg(domainMsg, "intake.categories"),
  categoryInvalid: vmsg(domainMsg, "intake.categoryInvalid"),
  categoryArchived: vmsg(domainMsg, "intake.categoryArchived"),
  serviceInvalid: vmsg(domainMsg, "intake.serviceInvalid"),
  serviceCategory: vmsg(domainMsg, "intake.serviceCategory"),
  serviceArchived: vmsg(domainMsg, "intake.serviceArchived"),
  description: vmsg(domainMsg, "intake.description", { min: DESCRIPTION_MIN }),
  deadline: vmsg(domainMsg, "intake.deadline"),
  domainOtherCustomer: vmsg(domainMsg, "intake.domainOtherCustomer"),
  domainMissing: vmsg(domainMsg, "intake.domainMissing"),
} as const;

/** What the client needs to show a customer (search results, selected chip). */
export type CustomerOption = {
  id: string;
  kind: "privato" | "azienda";
  name: string;
  companyName: string | null;
  phone: string | null;
  email: string | null;
  /** Structured address (null on customers created before shipping or without one). */
  addressParts: AddressParts | null;
  /** `customer.address`: formatted text, or the free text of a legacy customer. */
  addressText: string | null;
};

/** A project the new one can be linked to ("Progetto collegato"): another project of the same customer. */
export type LinkableJob = { id: string; code: string; title: string; createdAt: string; status: string };

/** A domain of the customer a project can be about (`domainId`). */
export type DomainOption = { id: string; name: string };

export type IntakeDraft = {
  /** Client id of this intake (uuid), sent with the submit so a retried save never creates a second project. */
  intakeId: string;
  customer: CustomerOption | null;
  title: string;
  /** Chosen categories (ids); at least one is required. */
  categoryIds: string[];
  /** Chosen services (ids), each of a chosen category; optional. */
  serviceIds: string[];
  /** The brief. */
  description: string;
  urgency: Urgency;
  /** Expected delivery `YYYY-MM-DD`; "" = none. */
  deadline: string;
  domain: DomainOption | null;
  linkedJob: { id: string; code: string } | null;
  /** Explicit assignees (user ids); empty = the assignment rules decide. */
  assigneeIds: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isIntakeId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** uuid v4; `crypto.randomUUID` is missing outside secure contexts, `getRandomValues` is not. */
export function newIntakeId(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function emptyDraft(
  prefill: Partial<Pick<IntakeDraft, "customer" | "linkedJob" | "categoryIds" | "serviceIds" | "domain">> = {},
): IntakeDraft {
  return {
    intakeId: newIntakeId(),
    customer: prefill.customer ?? null,
    title: "",
    categoryIds: prefill.categoryIds ?? [],
    serviceIds: prefill.serviceIds ?? [],
    description: "",
    urgency: "standard",
    deadline: "",
    domain: prefill.domain ?? null,
    linkedJob: prefill.linkedJob ?? null,
    assigneeIds: [],
  };
}

/** A valid deadline: a real calendar day `YYYY-MM-DD` between 2000 and 2099. */
export function isDeadline(v: unknown): v is string {
  return isDateKey(v) && v >= "2000-01-01" && v <= "2099-12-31";
}

/** Nothing worth keeping (used to skip saving / offering a draft). */
export function isDraftEmpty(d: IntakeDraft): boolean {
  return !d.customer && d.categoryIds.length === 0 && d.serviceIds.length === 0 && !d.title.trim() && !d.description.trim() && !d.deadline && !d.domain && !d.linkedJob && d.assigneeIds.length === 0;
}

/** Version 3: categories and services (v2 had a work line and a project type) — older drafts are discarded, not migrated. */
export const DRAFT_VERSION = 3;
const DRAFT_PREFIX = "intake-draft-";
/** Per user, so drafts never leak between operators sharing a browser. */
export const draftKey = (userId: string) => `${DRAFT_PREFIX}${userId}`;

/** Removes every intake draft (all users); called at sign-out. */
export function clearIntakeDrafts(storage: Pick<Storage, "length" | "key" | "removeItem">): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(DRAFT_PREFIX)) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
}

/** JSON for localStorage. */
export function serializeDraft(d: IntakeDraft, savedAt: Date, o: { ignoredOnce?: boolean } = {}): string {
  return JSON.stringify({
    v: DRAFT_VERSION,
    savedAt: savedAt.toISOString(),
    ...(o.ignoredOnce ? { ignoredOnce: true } : {}),
    draft: d,
  });
}

/** A parsed stored draft. `ignoredOnce`: another intake was already saved while it was on offer. */
export type StoredDraft = { draft: IntakeDraft; savedAt: Date; ignoredOnce: boolean };

const isStr = (v: unknown): v is string => typeof v === "string";

/** The customer's address saved in a draft: valid or dropped (the server is the source of truth). */
function draftAddress(v: unknown): AddressParts | null {
  if (v === null || v === undefined) return null;
  const r = addressPartsSchema.safeParse(v);
  return r.success ? r.data : null;
}
const str = (v: unknown) => (isStr(v) ? v : "");

/** Parses a stored draft; null when missing, corrupt or of another version. */
export function parseDraft(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { v, savedAt, draft, ignoredOnce } = data as {
    v?: unknown;
    savedAt?: unknown;
    draft?: Record<string, unknown>;
    ignoredOnce?: unknown;
  };
  if (v !== DRAFT_VERSION || !draft || typeof draft !== "object") return null;
  const base = emptyDraft();
  const c = draft.customer as Record<string, unknown> | null | undefined;
  const lj = draft.linkedJob as Record<string, unknown> | null | undefined;
  const dm = draft.domain as Record<string, unknown> | null | undefined;
  const result: IntakeDraft = {
    ...base,
    intakeId: isIntakeId(draft.intakeId) ? draft.intakeId : base.intakeId,
    customer:
      c && isStr(c.id) && isStr(c.name)
        ? {
            id: c.id,
            kind: c.kind === "azienda" ? "azienda" : "privato",
            name: c.name,
            companyName: isStr(c.companyName) ? c.companyName : null,
            phone: isStr(c.phone) ? c.phone : null,
            email: isStr(c.email) ? c.email : null,
            addressParts: draftAddress(c.addressParts),
            addressText: isStr(c.addressText) && c.addressText ? c.addressText : null,
          }
        : null,
    title: str(draft.title),
    categoryIds: Array.isArray(draft.categoryIds) ? [...new Set(draft.categoryIds.filter(isStr))] : [],
    serviceIds: Array.isArray(draft.serviceIds) ? [...new Set(draft.serviceIds.filter(isStr))] : [],
    description: str(draft.description),
    urgency: URGENCY_OPTIONS.some((u) => u.key === draft.urgency) ? (draft.urgency as Urgency) : "standard",
    deadline: isDeadline(draft.deadline) ? draft.deadline : "",
    domain: dm && isStr(dm.id) && isStr(dm.name) ? { id: dm.id, name: dm.name } : null,
    linkedJob: lj && isStr(lj.id) && isStr(lj.code) ? { id: lj.id, code: lj.code } : null,
    assigneeIds: Array.isArray(draft.assigneeIds) ? draft.assigneeIds.filter(isStr) : [],
  };
  const at = isStr(savedAt) ? new Date(savedAt) : new Date(NaN);
  return { draft: result, savedAt: Number.isNaN(at.getTime()) ? new Date(0) : at, ignoredOnce: ignoredOnce === true };
}

/** Client-side checks with the same Italian messages the server uses. */
export function validateDraft(d: IntakeDraft): FieldErrors {
  const e: FieldErrors = {};
  if (!d.customer) e.customerId = MSG.customer;
  const title = d.title.trim();
  if (!title) e.title = MSG.title;
  else if (title.length > TITLE_MAX) e.title = MSG.titleLong;
  if (d.categoryIds.length === 0) e.categoryIds = MSG.categories;
  if (d.description.trim().length < DESCRIPTION_MIN) e.description = MSG.description;
  if (d.deadline && !isDeadline(d.deadline)) e.deadline = MSG.deadline;
  return e;
}

/** Shape accepted by the server's `intakeInput` (structurally `IntakeInput`). */
export type IntakePayload = {
  customerId: string;
  title: string;
  categoryIds: string[];
  serviceIds?: string[];
  description: string;
  urgency: Urgency;
  deadline?: string;
  domainId?: string;
  linkedJobId?: string;
  assigneeIds?: string[];
};

/** Payload for `createJobAction`. */
export function draftToPayload(d: IntakeDraft): IntakePayload {
  return {
    customerId: d.customer?.id ?? "",
    title: d.title.trim(),
    categoryIds: d.categoryIds,
    ...(d.serviceIds.length ? { serviceIds: d.serviceIds } : {}),
    description: d.description.trim(),
    urgency: d.urgency,
    ...(d.deadline ? { deadline: d.deadline } : {}),
    ...(d.domain ? { domainId: d.domain.id } : {}),
    ...(d.linkedJob ? { linkedJobId: d.linkedJob.id } : {}),
    ...(d.assigneeIds.length ? { assigneeIds: d.assigneeIds } : {}),
  };
}

/** First message per dotted path (zod issues → field errors). */
export function fieldErrorsFromIssues(issues: { path: readonly PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) {
    const key = i.path.map(String).join(".") || "form";
    out[key] ??= i.message;
  }
  return out;
}

/** Where to go after a successful save. */
export function intakeTarget(jobId: string, after: IntakeAfter): string {
  const base = projectHref(jobId);
  return after === "print" ? `${base}?stampa=1` : after === "sign" ? `${base}?firma=1` : base;
}
