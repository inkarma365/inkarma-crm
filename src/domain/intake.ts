import { addressPartsSchema, type AddressParts } from "./address";
import { DEVICE_TYPES, type Workspace } from "./catalog";
import { isNoSerial, normalizeSerial } from "./serial";

/** Pure state, validation and (de)serialization for the "Nuova presa in carico" form. */

export type Urgency = "standard" | "priorita" | "emergenza";
export type IntakeMode = "banco" | "corriere";
export type IntakeAfter = "open" | "print" | "sign";
/** Field path ("customerId", "devices.0.serial", …) → Italian message. */
export type FieldErrors = Record<string, string>;

export const URGENCY_OPTIONS: { key: Urgency; label: string }[] = [
  { key: "standard", label: "Standard" },
  { key: "priorita", label: "Priorità" },
  { key: "emergenza", label: "Emergenza" },
];
export const INTAKE_MODE_OPTIONS: { key: IntakeMode; label: string }[] = [
  { key: "banco", label: "Banco" },
  { key: "corriere", label: "Corriere" },
];

export const NO_SERIAL = "0000";
export const MSG = {
  customer: "Seleziona o crea un cliente",
  deviceType: "Scegli il tipo di dispositivo",
  serial: "Il seriale è obbligatorio",
  serialRepeated: "Seriale duplicato nella stessa pratica",
  duplicateChoice: "Indica se è lo stesso dispositivo o un altro",
  description: "Descrivi il problema (almeno 3 caratteri)",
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

/** A job the RE intake can link to ("Collega a pratica di recupero"). */
export type LinkableJob = { id: string; code: string; createdAt: string; status: string; devices: string };

/** JSON-safe version of `checkSerial` for the browser (route + action). */
export type SerialCandidate = {
  device: { id: string; type: string; brand: string | null; model: string | null; serial: string };
  jobs: { id: string; code: string; createdAt: string; status: string }[];
};
export type SerialCheckDto = {
  normalized: string;
  noSerial: boolean;
  existing: SerialCandidate | null;
  printedMatches: SerialCandidate[];
};

export function serialCandidates(c: SerialCheckDto | null | undefined): SerialCandidate[] {
  if (!c) return [];
  return [...(c.existing ? [c.existing] : []), ...c.printedMatches];
}

export type DraftDevice = {
  /** Stable React key; not sent to the server. */
  key: string;
  serial: string;
  brand: string;
  model: string;
  capacity: string;
  sameAsDeviceId?: string;
  differentDevice?: boolean;
};

export type IntakeDraft = {
  /** Client id of this intake (uuid), sent with the submit so a retried save never creates a second job. */
  intakeId: string;
  workspace: Workspace;
  customer: CustomerOption | null;
  /** One device type per intake; "" until chosen. */
  deviceType: string;
  devices: DraftDevice[];
  symptoms: string[];
  description: string;
  accessories: string;
  visualCondition: string;
  priorityData: string;
  /** RD password / encryption. Never persisted in the draft. */
  secret: string;
  destinationMedia: string;
  urgency: Urgency;
  intakeMode: IntakeMode;
  tracking: string;
  linkedJob: { id: string; code: string } | null;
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

let keySeq = 0;
export function newDevice(): DraftDevice {
  keySeq += 1;
  return { key: `d${Date.now().toString(36)}${keySeq}`, serial: "", brand: "", model: "", capacity: "" };
}

export function emptyDraft(
  workspace: Workspace,
  prefill: Partial<Pick<IntakeDraft, "customer" | "linkedJob" | "deviceType">> = {},
): IntakeDraft {
  return {
    intakeId: newIntakeId(),
    workspace,
    customer: prefill.customer ?? null,
    deviceType: prefill.deviceType ?? "",
    devices: [newDevice()],
    symptoms: [],
    description: "",
    accessories: "",
    visualCondition: "",
    priorityData: "",
    secret: "",
    destinationMedia: "",
    urgency: "standard",
    intakeMode: "banco",
    tracking: "",
    linkedJob: prefill.linkedJob ?? null,
  };
}

export function isMultiDisk(ws: Workspace, type: string): boolean {
  return !!DEVICE_TYPES[ws].find((t) => t.key === type)?.multiDisk;
}

/** Only PCB repairs can be linked to a recovery job. */
export function canLinkRecovery(ws: Workspace, type: string): boolean {
  return ws === "re" && type === "pcb_hdd_ssd";
}

/** Capacity matters for storage; hidden for consoles, boards, phones in RE. */
export function showsCapacity(ws: Workspace, type: string): boolean {
  return ws === "rd" || type === "pcb_hdd_ssd";
}

/** Rows actually part of the intake: all disks for multi-disk types, else the first. */
export function visibleDevices(d: IntakeDraft): DraftDevice[] {
  return isMultiDisk(d.workspace, d.deviceType) ? d.devices : d.devices.slice(0, 1);
}

/** Nothing worth keeping (used to skip saving / offering a draft). */
export function isDraftEmpty(d: IntakeDraft): boolean {
  const text = [d.description, d.accessories, d.visualCondition, d.priorityData, d.destinationMedia, d.tracking];
  return (
    !d.customer &&
    !d.deviceType &&
    d.symptoms.length === 0 &&
    text.every((t) => !t.trim()) &&
    d.devices.every((x) => !x.serial.trim() && !x.brand.trim() && !x.model.trim() && !x.capacity.trim())
  );
}

export const DRAFT_VERSION = 1;
const DRAFT_PREFIX = "intake-draft-";
/** Per workspace and per user, so drafts never leak between operators sharing a browser. */
export const draftKey = (ws: Workspace, userId: string) => `${DRAFT_PREFIX}${ws}:${userId}`;

/** Removes every intake draft (all workspaces, all users); called at sign-out. */
export function clearIntakeDrafts(storage: Pick<Storage, "length" | "key" | "removeItem">): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(DRAFT_PREFIX)) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
}

/** JSON for localStorage. The RD password is stripped. */
export function serializeDraft(d: IntakeDraft, savedAt: Date, o: { ignoredOnce?: boolean } = {}): string {
  const { secret: _secret, ...rest } = d;
  void _secret;
  return JSON.stringify({
    v: DRAFT_VERSION,
    savedAt: savedAt.toISOString(),
    ...(o.ignoredOnce ? { ignoredOnce: true } : {}),
    draft: rest,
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

/** Parses a stored draft; null when missing, corrupt, too new or for another workspace. */
export function parseDraft(raw: string | null, ws: Workspace): StoredDraft | null {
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
  if (v !== DRAFT_VERSION || !draft || typeof draft !== "object" || draft.workspace !== ws) return null;
  const base = emptyDraft(ws);
  const types = DEVICE_TYPES[ws].map((t) => t.key);
  const devices = Array.isArray(draft.devices)
    ? (draft.devices as Record<string, unknown>[])
        .filter((x) => x && typeof x === "object")
        .map((x) => ({
          ...newDevice(),
          serial: str(x.serial),
          brand: str(x.brand),
          model: str(x.model),
          capacity: str(x.capacity),
          ...(isStr(x.sameAsDeviceId) ? { sameAsDeviceId: x.sameAsDeviceId } : {}),
          ...(x.differentDevice === true ? { differentDevice: true } : {}),
        }))
    : [];
  const c = draft.customer as Record<string, unknown> | null | undefined;
  const lj = draft.linkedJob as Record<string, unknown> | null | undefined;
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
    deviceType: isStr(draft.deviceType) && types.includes(draft.deviceType) ? draft.deviceType : "",
    devices: devices.length ? devices : base.devices,
    symptoms: Array.isArray(draft.symptoms) ? draft.symptoms.filter(isStr) : [],
    description: str(draft.description),
    accessories: str(draft.accessories),
    visualCondition: str(draft.visualCondition),
    priorityData: str(draft.priorityData),
    destinationMedia: str(draft.destinationMedia),
    urgency: URGENCY_OPTIONS.some((u) => u.key === draft.urgency) ? (draft.urgency as Urgency) : "standard",
    intakeMode: draft.intakeMode === "corriere" ? "corriere" : "banco",
    tracking: str(draft.tracking),
    linkedJob: lj && isStr(lj.id) && isStr(lj.code) ? { id: lj.id, code: lj.code } : null,
  };
  const at = isStr(savedAt) ? new Date(savedAt) : new Date(NaN);
  return { draft: result, savedAt: Number.isNaN(at.getTime()) ? new Date(0) : at, ignoredOnce: ignoredOnce === true };
}

/**
 * Client-side checks with the same Italian messages the server uses.
 * `pendingChoice` = device indexes whose serial matched an archived device
 * and still need "È lo stesso dispositivo" / "È un altro dispositivo".
 */
export function validateDraft(d: IntakeDraft, pendingChoice: number[] = []): FieldErrors {
  const e: FieldErrors = {};
  if (!d.customer) e.customerId = MSG.customer;
  if (!d.deviceType) e.deviceType = MSG.deviceType;
  const seen = new Set<string>();
  visibleDevices(d).forEach((dev, i) => {
    const n = normalizeSerial(dev.serial);
    if (!n) e[`devices.${i}.serial`] = MSG.serial;
    else if (!isNoSerial(n)) {
      if (seen.has(n)) e[`devices.${i}.serial`] = MSG.serialRepeated;
      seen.add(n);
    }
    if (!e[`devices.${i}.serial`] && pendingChoice.includes(i)) e[`devices.${i}.serial`] = MSG.duplicateChoice;
  });
  if (d.description.trim().length < 3) e.description = MSG.description;
  return e;
}

/** Shape accepted by the server's `intakeInput` (structurally `IntakeInput`). */
export type IntakePayload = {
  workspace: Workspace;
  customerId: string;
  devices: {
    type: string;
    serial: string;
    brand?: string;
    model?: string;
    capacity?: string;
    sameAsDeviceId?: string;
    differentDevice?: boolean;
    position?: number;
  }[];
  symptoms: string[];
  description: string;
  priorityData?: string;
  secret?: string;
  destinationMedia?: string;
  accessories?: string;
  visualCondition?: string;
  intakeMode: IntakeMode;
  tracking?: string;
  urgency: Urgency;
  linkedJobId?: string;
};

const opt = (s: string) => (s.trim() ? s.trim() : undefined);

/** Payload for `createJobAction`. */
export function draftToPayload(d: IntakeDraft): IntakePayload {
  const rd = d.workspace === "rd";
  const capacity = showsCapacity(d.workspace, d.deviceType);
  return {
    workspace: d.workspace,
    customerId: d.customer?.id ?? "",
    devices: visibleDevices(d).map((x, i) => ({
      type: d.deviceType,
      serial: x.serial.trim(),
      brand: opt(x.brand),
      model: opt(x.model),
      capacity: capacity ? opt(x.capacity) : undefined,
      ...(x.sameAsDeviceId ? { sameAsDeviceId: x.sameAsDeviceId } : {}),
      ...(x.differentDevice ? { differentDevice: true } : {}),
      position: i + 1,
    })),
    symptoms: d.symptoms,
    description: d.description.trim(),
    priorityData: rd ? opt(d.priorityData) : undefined,
    secret: rd ? opt(d.secret) : undefined,
    destinationMedia: rd ? opt(d.destinationMedia) : undefined,
    accessories: opt(d.accessories),
    visualCondition: opt(d.visualCondition),
    intakeMode: d.intakeMode,
    tracking: d.intakeMode === "corriere" ? opt(d.tracking) : undefined,
    urgency: d.urgency,
    linkedJobId: canLinkRecovery(d.workspace, d.deviceType) ? d.linkedJob?.id : undefined,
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
  const base = `/pratiche/${jobId}`;
  return after === "print" ? `${base}?stampa=1` : after === "sign" ? `${base}?firma=1` : base;
}

/** "Disco 2" label for multi-disk rows. */
export const diskLabel = (i: number) => `Disco ${i + 1}`;

/** Label of a device type from either workspace (falls back to the key). */
export function deviceTypeLabel(type: string): string {
  return [...DEVICE_TYPES.rd, ...DEVICE_TYPES.re].find((t) => t.key === type)?.label ?? type;
}
