"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { getLocale, getT } from "@/i18n/server";
import calendarActions from "@/i18n/messages/calendar-actions";
import { requireUser } from "@/lib/session";
import { confirmDomainAgentEdit } from "@/server/domains";
import { userMessage } from "@/server/errors";
import {
  cancelService,
  confirmServiceAgentEdit,
  createService,
  deleteService,
  markDomainRenewed,
  markRenewalPaid,
  markServiceRenewed,
  reactivateService,
  updateService,
  type RenewalPaymentInput,
  type ServiceInput,
} from "@/server/services";

export type ServiceActionResult = { ok: true; message?: string } | { ok: false; error: string };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;

const invalid = async (): Promise<ServiceActionResult> => ({ ok: false, error: (await getT(calendarActions))("invalidRequest") });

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
    parentServiceId: s("parentServiceId") ?? null,
    paymentMethod: (s("paymentMethod") ?? null) as ServiceInput["paymentMethod"],
    reminderDays: Array.isArray(r.reminderDays) ? (r.reminderDays as number[]).slice(0, 10) : null,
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
    return { ok: false, error: userMessage(e, context, await getLocale()) };
  }
}

export async function createServiceAction(customerId: string, raw: unknown): Promise<ServiceActionResult> {
  if (!isId(customerId)) return invalid();
  return run("createService", customerId, (uid) => {
    createService(getDb(), customerId, pickInput(raw), uid);
  });
}

export async function updateServiceAction(id: string, customerId: string, raw: unknown): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return invalid();
  return run("updateService", customerId, () => {
    updateService(getDb(), id, pickInput(raw));
  });
}

export async function deleteServiceAction(id: string, customerId: string): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return invalid();
  return run("deleteService", customerId, () => deleteService(getDb(), id));
}

export async function setServiceCancelledAction(id: string, customerId: string, cancelled: boolean, withChildren = false): Promise<ServiceActionResult> {
  if (!isId(id) || !isId(customerId)) return invalid();
  return run("cancelService", customerId, () =>
    cancelled === true ? cancelService(getDb(), id, new Date(), { withChildren: withChildren === true }) : reactivateService(getDb(), id),
  );
}

/** Only the known fields of the payment dialogs; zod does the real validation. */
function pickPayment(raw: unknown): RenewalPaymentInput {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : null);
  return {
    amountCents: typeof r.amountCents === "number" ? r.amountCents : null,
    paid: typeof r.paid === "boolean" ? r.paid : null,
    method: s("method") as RenewalPaymentInput["method"],
    paidAt: s("paidAt"),
    note: s("note"),
    expectedFrom: s("expectedFrom"),
  };
}

/** «Registra rinnovo» of a service or of a managed domain, with its payment. */
export async function registerRenewalAction(
  kind: "servizio" | "dominio",
  id: string,
  customerId: string,
  raw: unknown,
): Promise<ServiceActionResult> {
  if ((kind !== "servizio" && kind !== "dominio") || !isId(id) || !isId(customerId)) return invalid();
  const result = await run("registerRenewal", customerId, (uid) => {
    const payment = pickPayment(raw);
    if (kind === "servizio") markServiceRenewed(getDb(), id, uid, new Date(), payment);
    else markDomainRenewed(getDb(), id, uid, payment);
  });
  if (result.ok && kind === "dominio") {
    revalidatePath("/domini");
    revalidatePath(`/domini/${id}`);
  }
  return result;
}

/** «Segna pagato» on a renewal still to collect. */
export async function markRenewalPaidAction(logId: string, customerId: string, raw: unknown): Promise<ServiceActionResult> {
  if (!isId(logId) || !isId(customerId)) return invalid();
  return run("markRenewalPaid", customerId, (uid) => {
    const p = pickPayment(raw);
    markRenewalPaid(getDb(), logId, { method: p.method, paidAt: p.paidAt, note: p.note }, uid);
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
