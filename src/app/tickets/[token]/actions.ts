"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { userMessage } from "@/server/errors";
import {
  confirmFromPortal,
  customerReopen,
  customerReply,
  customerResolve,
  submitCsat,
  type PublicCtx,
  type PublicFailure,
} from "@/server/tickets/public";

/** What a portal form shows after its action. `message` is plain Italian text. */
export type PortalState =
  | { kind: "idle" }
  | { kind: "ok"; message: string }
  | { kind: "error"; error?: string; fieldErrors: Record<string, string> };

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

async function ctx(): Promise<PublicCtx> {
  return { ip: clientIp(await headers()) };
}

const failure = (r: PublicFailure): PortalState => ({ kind: "error", error: r.error, fieldErrors: r.fieldErrors ?? {} });
const crash = (e: unknown, where: string): PortalState => ({ kind: "error", error: userMessage(e, where), fieldErrors: {} });

/**
 * Public portal actions (NO session): each one re-reads the token from the form, re-validates it and
 * applies its own rate limit in `src/server/tickets/public.ts`. Pages are dynamic, so
 * `revalidatePath` refreshes what the customer sees.
 */
export async function confirmAction(_prev: PortalState, form: FormData): Promise<PortalState> {
  const token = text(form, "token");
  try {
    const r = await confirmFromPortal(getDb(), token, await ctx());
    if (!r.ok) return failure(r);
  } catch (e) {
    return crash(e, "confirmTicket");
  }
  revalidatePath(`/tickets/${token}`);
  return { kind: "ok", message: "Richiesta confermata. Grazie!" };
}

/** FormData: token, body, attachments. A reply to a ticket closed for too long opens a new one: the customer follows it. */
export async function replyAction(_prev: PortalState, form: FormData): Promise<PortalState> {
  const token = text(form, "token");
  const files = form.getAll("attachments").filter((f): f is File => f instanceof File);
  let next: string | null = null;
  let dropped = false;
  try {
    const r = await customerReply(getDb(), { token, body: text(form, "body") }, files, await ctx());
    if (!r.ok) return failure(r);
    if (r.token !== token) next = r.token;
    dropped = !!r.attachmentsDropped;
  } catch (e) {
    return crash(e, "customerReply");
  }
  if (next) redirect(`/tickets/${next}`);
  revalidatePath(`/tickets/${token}`);
  return {
    kind: "ok",
    message: dropped ? "Messaggio inviato, ma non siamo riusciti a salvare gli allegati. Grazie!" : "Messaggio inviato. Grazie!",
  };
}

export async function resolveAction(_prev: PortalState, form: FormData): Promise<PortalState> {
  const token = text(form, "token");
  try {
    const r = await customerResolve(getDb(), token, await ctx());
    if (!r.ok) return failure(r);
  } catch (e) {
    return crash(e, "customerResolve");
  }
  revalidatePath(`/tickets/${token}`);
  return { kind: "ok", message: "Ne siamo felici: la richiesta è segnata come risolta." };
}

export async function reopenAction(_prev: PortalState, form: FormData): Promise<PortalState> {
  const token = text(form, "token");
  try {
    const r = await customerReopen(getDb(), token, await ctx());
    if (!r.ok) return failure(r);
  } catch (e) {
    return crash(e, "customerReopen");
  }
  revalidatePath(`/tickets/${token}`);
  return { kind: "ok", message: "Abbiamo riaperto la richiesta: la riprenderemo al più presto." };
}

/** FormData: token, rating (1-5), comment. */
export async function csatAction(_prev: PortalState, form: FormData): Promise<PortalState> {
  const token = text(form, "token");
  try {
    const r = await submitCsat(getDb(), { token, rating: text(form, "rating"), comment: text(form, "comment") }, await ctx());
    if (!r.ok) return failure(r);
  } catch (e) {
    return crash(e, "submitCsat");
  }
  revalidatePath(`/tickets/${token}`);
  return { kind: "ok", message: "Grazie per il suo voto!" };
}
