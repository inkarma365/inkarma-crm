"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { confirmDomainAgentEdit } from "@/server/domains";
import { userMessage } from "@/server/errors";
import {
  cancelService,
  confirmServiceAgentEdit,
  createService,
  deleteService,
  markServiceRenewed,
  reactivateService,
  updateService,
  type ServiceInput,
} from "@/server/services";

export type ServiceActionResult = { ok: true; message?: string } | { ok: false; error: string };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;

/** Pick only the known fields of the untrusted browser payload; zod does the real validation. */
function pickInput(raw: unknown): ServiceInput {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : undefined);
  const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : undefined);
  const b = (k: string) => (typeof r[k] === "boolean" ? (r[k] as boolean) : undefined);
  return {
    kind: s("kind") as ServiceInput["kind"],
    description: s("description") ?? "",
    domainId: s("domainId") ?? null,
    provider: s("provider") ?? null,
    priceCents: n("priceCents") as number,
    costCents: n("costCents") ?? null,
    period: s("period") as ServiceInput["period"],
    startedAt: s("startedAt") ?? null,
    nextRenewalAt: s("nextRenewalAt") ?? "",
    autoRenew: b("autoRenew"),
    reminderEnabled: b("reminderEnabled"),
    notes: s("notes") ?? null,
  };
}

function refresh(customerId?: string) {
  if (customerId) revalidatePath(`/clienti/${customerId}`);
  else revalidatePath("/clienti/[id]", "page");
  revalidatePath("/rinnovi");
}

async function run(context: string, customerId: string | undefined, fn: (userId: string) => string | void): Promise<ServiceActionResult> {
  const user = await requireUser();
  try {
    const message = fn(user.id);
    refresh(customerId);
    return message ? { ok: true, message } : { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, context) };
  }
}

export async function createServiceAction(customerId: string, raw: unknown): Promise<ServiceActionResult> {
  if (!isId(customerId)) return { ok: false, error: "Richiesta non valida" };
  return run("createService", customerId, (uid) => {
    createService(getDb(), customerId, pickInput(raw), uid);
  });
}

export async function updateServiceAction(id: string, customerId: string, raw: unknown): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return { ok: false, error: "Richiesta non valida" };
  return run("updateService", customerId, () => {
    updateService(getDb(), id, pickInput(raw));
  });
}

export async function deleteServiceAction(id: string, customerId: string): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return { ok: false, error: "Richiesta non valida" };
  return run("deleteService", customerId, () => deleteService(getDb(), id));
}

export async function setServiceCancelledAction(id: string, customerId: string, cancelled: boolean): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return { ok: false, error: "Richiesta non valida" };
  return run("cancelService", customerId, () => (cancelled === true ? cancelService(getDb(), id) : reactivateService(getDb(), id)));
}

export async function markServiceRenewedAction(id: string, customerId?: string): Promise<ServiceActionResult> {
  if (!isId(id) || (customerId !== undefined && !isId(customerId))) return { ok: false, error: "Richiesta non valida" };
  return run("markServiceRenewed", customerId, (uid) => {
    markServiceRenewed(getDb(), id, uid);
  });
}

/**
 * A person confirms a service or domain an agent wrote: its renewal reminders resume. The service
 * layer refuses service accounts (assertPerson); the pages that show the item are revalidated.
 */
export async function confirmAgentEditAction(kind: "servizio" | "dominio", id: string, customerId?: string): Promise<ServiceActionResult> {
  if ((kind !== "servizio" && kind !== "dominio") || !isId(id) || (customerId !== undefined && !isId(customerId))) {
    return { ok: false, error: "Richiesta non valida" };
  }
  const user = await requireUser();
  try {
    if (kind === "servizio") confirmServiceAgentEdit(getDb(), id, user);
    else confirmDomainAgentEdit(getDb(), id, user);
    refresh(customerId);
    if (kind === "dominio") {
      revalidatePath("/domini");
      revalidatePath(`/domini/${id}`);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "confirmAgentEdit") };
  }
}
