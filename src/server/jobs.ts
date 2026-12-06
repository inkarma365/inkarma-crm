import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod-it";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { assignmentRule, customer, device, job, jobAssignee, jobDevice, statusEvent } from "@/db/schema";
import { DEVICE_TYPES, WORKSPACES, type Workspace } from "@/domain/catalog";
import { formatJobCode } from "@/domain/codes";
import { encryptSecret } from "@/domain/crypto";
import { MSG } from "@/domain/intake";
import { matchAssignees, matchRuleAssignees, type Rule } from "@/domain/rules";
import { isNoSerial, normalizeSerial } from "@/domain/serial";
import { getActiveUserIds } from "@/server/active-users";
import type { Deps } from "@/server/deps";
import { DuplicateSerialError, InvalidSerialError, intakeDevice, resolveDevice, type IntakeDevice } from "@/server/devices";
import { getSecretsKey } from "@/server/secrets";
import { nextSequence } from "@/server/sequences";

export { getActiveUserIds };
export type { IntakeDevice };
export type Job = typeof job.$inferSelect;

/** A business-rule failure tied to one input field (`null` = whole form). Message in Italian. */
export class IntakeFieldError extends Error {
  field: string | null;
  constructor(field: string | null, message: string) {
    super(message);
    this.name = "IntakeFieldError";
    this.field = field;
  }
}

const optText = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const WS = ["rd", "re"] as const;
const URG = ["standard", "priorita", "emergenza"] as const;

/**
 * An intake row: the serial is mandatory ("0000" = no serial, a DF- code is generated).
 * The device service alone (resolveDevice) still treats "" as no serial.
 */
const intakeRow = intakeDevice.extend({
  serial: z
    .string({ error: MSG.serial })
    .refine((s) => normalizeSerial(s) !== "", MSG.serial),
});

export const intakeInput = z
  .object({
    workspace: z.enum(WS),
    customerId: z.string({ error: "Seleziona o crea un cliente" }).min(1, "Seleziona o crea un cliente"),
    devices: z.array(intakeRow).min(1, "Aggiungi almeno un dispositivo"),
    category: optText,
    symptoms: z.array(z.string()).default([]),
    description: z.string().trim().min(3, "Descrivi il problema (almeno 3 caratteri)"),
    priorityData: optText,
    secret: optText,
    destinationMedia: optText,
    accessories: optText,
    visualCondition: optText,
    intakeMode: z.enum(["banco", "corriere"]),
    tracking: optText,
    urgency: z.enum(URG),
    linkedJobId: optText,
  })
  .superRefine((v, ctx) => {
    const allowed = DEVICE_TYPES[v.workspace].map((t) => t.key);
    const seen = new Set<string>();
    v.devices.forEach((d, i) => {
      if (!allowed.includes(d.type)) {
        ctx.addIssue({ code: "custom", message: "Tipo di dispositivo non valido", path: ["devices", i, "type"] });
      }
      const n = normalizeSerial(d.serial);
      if (n && !isNoSerial(n)) {
        if (seen.has(n)) {
          ctx.addIssue({
            code: "custom",
            message: "Seriale duplicato nella stessa pratica",
            path: ["devices", i, "serial"],
          });
        }
        seen.add(n);
      }
    });
  });
export type IntakeInput = z.input<typeof intakeInput>;

export const LINK_MISSING = "La pratica collegata non esiste";
export const LINK_INVALID =
  "Puoi collegare solo una pratica dello stesso cliente dell'altro reparto (recupero ↔ riparazione)";

/**
 * A linked job must exist, belong to the same customer and be in the other
 * workspace (RE repair ↔ RD recovery); a job can't link to itself.
 */
function assertLinkable(db: Db, linkedId: string, owner: { customerId: string; workspace: Workspace; selfId?: string }) {
  const linked = db
    .select({ id: job.id, customerId: job.customerId, workspace: job.workspace })
    .from(job)
    .where(eq(job.id, linkedId))
    .get();
  if (!linked) throw new IntakeFieldError("linkedJobId", LINK_MISSING);
  if (linked.id === owner.selfId || linked.customerId !== owner.customerId || linked.workspace === owner.workspace) {
    throw new IntakeFieldError("linkedJobId", LINK_INVALID);
  }
}

/** A transaction exposes the same query API as Db (sync driver). */
function asDb(tx: unknown): Db {
  return tx as Db;
}

function romeYear(d: Date): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric" }).format(d));
}

function loadRules(db: Db, workspace: Workspace): Rule[] {
  return db
    .select()
    .from(assignmentRule)
    .where(eq(assignmentRule.workspace, workspace))
    .orderBy(assignmentRule.position)
    .all();
}

export function jobDeviceTypes(db: Db, jobId: string): string[] {
  return db
    .select({ type: device.type })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, jobId))
    .all()
    .map((r) => r.type);
}

/**
 * Recompute the assignees of a job from the rules. Existing assignees are kept;
 * only missing ones are added. Returns the newly added user ids. Run it inside
 * a transaction when combined with other writes; call `deps.notify` afterwards.
 *
 * `fallbackToAll` (creation only): with no matching rule every active user is assigned.
 * On later edits a job that matches no rule keeps its current assignees instead.
 */
export function recomputeAssignees(db: Db, jobId: string, { fallbackToAll = true } = {}): string[] {
  const j = db.select().from(job).where(eq(job.id, jobId)).get();
  if (!j) throw new Error("Pratica non trovata");
  const wanted = (fallbackToAll ? matchAssignees : matchRuleAssignees)(
    loadRules(db, j.workspace),
    { workspace: j.workspace, deviceTypes: jobDeviceTypes(db, jobId), category: j.category, urgency: j.urgency },
    getActiveUserIds(db),
  );
  const current = new Set(
    db.select().from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId),
  );
  const added = wanted.filter((u) => !current.has(u));
  for (const userId of added) db.insert(jobAssignee).values({ jobId, userId }).run();
  return added;
}

function deviceLabels(types: string[], ws: Workspace): string {
  const cat = DEVICE_TYPES[ws];
  return [...new Set(types)].map((t) => cat.find((c) => c.key === t)?.label ?? t).join(", ");
}

/** The one notification for "you were assigned to a job", by the rules or by hand (Task 12b). */
export function assignmentNotice(
  j: { id: string; code: string; workspace: Workspace },
  deviceTypes: string[],
  customerName: string,
  userIds: string[],
): Parameters<Deps["notify"]>[0] {
  return {
    userIds,
    title: `Assegnata pratica ${j.code}`,
    body: `${deviceLabels(deviceTypes, j.workspace)} · ${customerName}`,
    url: `/pratiche/${j.id}`,
  };
}

/** Fire-and-forget `deps.notify` (never blocks or fails the caller); skipped when nobody is addressed. */
export function fireNotify(deps: Deps, payload: Parameters<Deps["notify"]>[0]) {
  if (payload.userIds.length === 0) return;
  try {
    deps.notify(payload).catch((e) => console.error("[notify] failed", e));
  } catch (e) {
    console.error("[notify] failed", e);
  }
}

/**
 * Disk positions for the devices of a new job: an explicit position is kept unless an earlier
 * device already took it; the others get the lowest free numbers, in order. Never duplicates.
 */
function devicePositions(explicit: (number | null | undefined)[]): number[] {
  const out: (number | null)[] = [];
  const used = new Set<number>();
  for (const p of explicit) {
    if (p != null && !used.has(p)) {
      used.add(p);
      out.push(p);
    } else out.push(null);
  }
  let next = 1;
  return out.map((p) => {
    if (p != null) return p;
    while (used.has(next)) next++;
    used.add(next);
    return next;
  });
}

/** Everything in one transaction; `deps.notify` fires after commit. */
export function createJob(
  db: Db,
  rawInput: IntakeInput,
  byUserId: string,
  deps: Deps,
): { job: Job; deviceIds: string[]; assigneeIds: string[] } {
  const input = intakeInput.parse(rawInput);
  const ws = input.workspace;
  const now = deps.now();
  const rd = ws === "rd";

  const result = db.transaction((txn) => {
    const tx = asDb(txn);
    const cust = tx.select().from(customer).where(eq(customer.id, input.customerId)).get();
    if (!cust) throw new IntakeFieldError("customerId", "Cliente non trovato");
    if (input.linkedJobId) assertLinkable(tx, input.linkedJobId, { customerId: input.customerId, workspace: ws });

    const deviceIds: string[] = [];
    const types: string[] = [];
    input.devices.forEach((d, i) => {
      try {
        deviceIds.push(resolveDevice(tx, d, now).deviceId);
      } catch (e) {
        if (e instanceof DuplicateSerialError || e instanceof InvalidSerialError) e.deviceIndex = i;
        throw e;
      }
      types.push(d.type);
    });
    if (new Set(deviceIds).size !== deviceIds.length) {
      throw new IntakeFieldError(null, "Dispositivo ripetuto nella stessa pratica");
    }

    const n = nextSequence(tx, `job:${WORKSPACES[ws].prefix}:${romeYear(now)}`);
    const id = crypto.randomUUID();
    const row = tx
      .insert(job)
      .values({
        id,
        code: formatJobCode(ws, romeYear(now), n),
        workspace: ws,
        customerId: input.customerId,
        status: "preso_in_carico",
        urgency: input.urgency,
        category: input.category ?? null,
        symptoms: input.symptoms,
        description: input.description,
        priorityData: rd ? (input.priorityData ?? null) : null,
        secretEnc: rd && input.secret ? encryptSecret(input.secret, getSecretsKey(), id) : null,
        destinationMedia: rd ? (input.destinationMedia ?? null) : null,
        accessories: input.accessories ?? null,
        visualCondition: input.visualCondition ?? null,
        intakeMode: input.intakeMode,
        tracking: input.tracking ?? null,
        linkedJobId: input.linkedJobId ?? null,
        publicToken: randomBytes(32).toString("base64url"),
        createdById: byUserId,
        createdAt: now,
        updatedAt: now,
        statusChangedAt: now,
      })
      .returning()
      .get();
    if (!row) throw new Error("Creazione pratica fallita");

    const positions = devicePositions(input.devices.map((d) => d.position));
    deviceIds.forEach((deviceId, i) =>
      tx.insert(jobDevice).values({ jobId: id, deviceId, position: positions[i] }).run(),
    );
    tx.insert(statusEvent)
      .values({
        id: crypto.randomUUID(),
        jobId: id,
        from: null,
        to: "preso_in_carico",
        byUserId,
        at: now,
        emailStatus: "disattivata",
      })
      .run();
    const assigneeIds = recomputeAssignees(tx, id);
    return { job: row, deviceIds, assigneeIds, types, customerName: cust.name };
  });

  fireNotify(deps, {
    userIds: result.assigneeIds,
    title: `Nuova pratica ${result.job.code}`,
    body: `${deviceLabels(result.types, ws)} · ${result.customerName}`,
    url: `/pratiche/${result.job.id}`,
  });
  return { job: result.job, deviceIds: result.deviceIds, assigneeIds: result.assigneeIds };
}

export const jobPatch = z
  .object({
    urgency: z.enum(URG),
    category: z.string().trim().nullable(),
    symptoms: z.array(z.string()),
    description: z.string().trim().min(3, "Descrivi il problema (almeno 3 caratteri)"),
    priorityData: z.string().trim().nullable(),
    secret: z.string().trim().nullable(),
    destinationMedia: z.string().trim().nullable(),
    accessories: z.string().trim().nullable(),
    visualCondition: z.string().trim().nullable(),
    intakeMode: z.enum(["banco", "corriere"]),
    tracking: z.string().trim().nullable(),
    linkedJobId: z.string().nullable(),
  })
  .partial()
  .strict();
export type JobPatch = z.input<typeof jobPatch>;

const emptyToNull = (v: string | null | undefined) => (v ? v : null);

/**
 * Edit non-device fields. When urgency or category change, assignees are
 * recomputed (existing ones kept, new ones added and notified). If no rule matches the
 * new values nobody is added: the "all active users" fallback applies only at creation.
 */
export function updateJobDetails(
  db: Db,
  id: string,
  rawPatch: JobPatch,
  byUserId: string,
  deps: Deps,
): { job: Job; addedAssigneeIds: string[] } {
  void byUserId;
  const p = jobPatch.parse(rawPatch);
  const now = deps.now();
  const out = db.transaction((txn) => {
    const tx = asDb(txn);
    const prev = tx.select().from(job).where(eq(job.id, id)).get();
    if (!prev) throw new Error("Pratica non trovata");
    const rd = prev.workspace === "rd";
    const set: Partial<typeof job.$inferInsert> = { updatedAt: now };
    if (p.urgency !== undefined) set.urgency = p.urgency;
    if (p.category !== undefined) set.category = emptyToNull(p.category);
    if (p.symptoms !== undefined) set.symptoms = p.symptoms;
    if (p.description !== undefined) set.description = p.description;
    if (p.accessories !== undefined) set.accessories = emptyToNull(p.accessories);
    if (p.visualCondition !== undefined) set.visualCondition = emptyToNull(p.visualCondition);
    if (p.intakeMode !== undefined) set.intakeMode = p.intakeMode;
    if (p.tracking !== undefined) set.tracking = emptyToNull(p.tracking);
    if (p.linkedJobId !== undefined) {
      set.linkedJobId = emptyToNull(p.linkedJobId);
      if (set.linkedJobId) {
        assertLinkable(tx, set.linkedJobId, { customerId: prev.customerId, workspace: prev.workspace, selfId: id });
      }
    }
    if (rd) {
      if (p.priorityData !== undefined) set.priorityData = emptyToNull(p.priorityData);
      if (p.destinationMedia !== undefined) set.destinationMedia = emptyToNull(p.destinationMedia);
      if (p.secret !== undefined) {
        set.secretEnc = p.secret ? encryptSecret(p.secret, getSecretsKey(), id) : null;
      }
    }
    const row = tx.update(job).set(set).where(eq(job.id, id)).returning().get();
    if (!row) throw new Error("Pratica non trovata");
    const routing =
      (p.urgency !== undefined && p.urgency !== prev.urgency) ||
      (p.category !== undefined && emptyToNull(p.category) !== prev.category);
    const added = routing ? recomputeAssignees(tx, id, { fallbackToAll: false }) : [];
    const types = jobDeviceTypes(tx, id);
    const cust = tx.select().from(customer).where(eq(customer.id, row.customerId)).get();
    return { row, added, types, customerName: cust?.name ?? "" };
  });
  fireNotify(deps, assignmentNotice(out.row, out.types, out.customerName, out.added));
  return { job: out.row, addedAssigneeIds: out.added };
}
