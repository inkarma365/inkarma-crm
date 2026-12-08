"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import { displayDomainName } from "@/domain/domain-name";
import { parseEuro } from "@/domain/money";
import { getLocale, getT } from "@/i18n/server";
import calendarActions from "@/i18n/messages/calendar-actions";
import calendarDomain from "@/i18n/messages/calendar-domain";
import { requireUser } from "@/lib/session";
import { createDomain, getDomain, updateDomain, deleteDomain, type DomainInput } from "@/server/domains";
import { getDeps } from "@/server/deps";
import { refreshDomainWhois } from "@/server/domain-lookup";
import { userMessage } from "@/server/errors";
import { checkDomainNow } from "@/server/uptime";
import { localizeStoredError } from "@/server/stored-errors";

export type DomainFormField =
  | "name"
  | "customerId"
  | "renewalPrice"
  | "expiresAtManual"
  | "monitorUrl"
  | "notes";

/** What the dialog sends (untrusted): only strings and booleans, the price still as typed. */
export type DomainFormPayload = {
  name: string;
  customerId: string;
  managedByUs: boolean;
  renewalPrice: string;
  reminderEnabled: boolean;
  expiresAtManual: string;
  monitorEnabled: boolean;
  monitorUrl: string;
  notes: string;
};

export type SaveDomainResult =
  | { ok: true; id: string }
  | { ok: false; error: string; field: DomainFormField | null };

const FIELDS: Record<string, DomainFormField> = {
  name: "name",
  customerId: "customerId",
  renewalPriceCents: "renewalPrice",
  expiresAtManual: "expiresAtManual",
  monitorUrl: "monitorUrl",
  notes: "notes",
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const invalidRequest = async () => (await getT(calendarActions))("invalidRequest");
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);

const logFail = (what: string) => (e: unknown) => console.error(`[domini] ${what}`, e);

/** Fire and forget: the lookups take seconds, the operator sees "Lettura dati in corso…" meanwhile. */
function readInBackground(id: string, opts: { monitor: boolean }) {
  const db = getDb();
  void Promise.resolve()
    .then(() => refreshDomainWhois(db, id, { now: () => new Date() }))
    .then(() => revalidatePath(`/domini/${id}`))
    .catch(logFail("refreshDomainWhois"));
  if (opts.monitor) {
    void Promise.resolve()
      .then(() => checkDomainNow(db, id, getDeps()))
      .then(() => revalidatePath(`/domini/${id}`))
      .catch(logFail("checkDomainNow"));
  }
}

/** Creates (`id` null) or edits a domain. A new domain, or a new name, is read in the background. */
export async function saveDomainAction(id: string | null, raw: DomainFormPayload): Promise<SaveDomainResult> {
  const user = await requireUser();
  if ((id !== null && (typeof id !== "string" || id.length > 100)) || typeof raw !== "object" || raw === null) {
    return { ok: false, error: await invalidRequest(), field: null };
  }
  const priceText = str(raw.renewalPrice).trim();
  const price = priceText === "" ? null : parseEuro(priceText);
  if (priceText !== "" && price === null) {
    return { ok: false, error: (await getT(calendarDomain))("actions.priceInvalid"), field: "renewalPrice" };
  }
  const input: DomainInput = {
    name: str(raw.name),
    customerId: str(raw.customerId),
    managedByUs: bool(raw.managedByUs, true),
    renewalPriceCents: price,
    reminderEnabled: bool(raw.reminderEnabled, true),
    expiresAtManual: str(raw.expiresAtManual),
    monitorEnabled: bool(raw.monitorEnabled, true),
    monitorUrl: str(raw.monitorUrl),
    notes: str(raw.notes),
  };
  const db = getDb();
  let row;
  let read = false;
  try {
    if (id === null) {
      row = createDomain(db, input, user.id, new Date());
      read = true;
    } else {
      const prev = getDomain(db, id);
      row = updateDomain(db, id, input, new Date());
      read = !!prev && prev.name !== row.name;
    }
  } catch (e) {
    const key = e instanceof ZodError ? String(e.issues[0]?.path[0] ?? "") : "";
    return { ok: false, error: userMessage(e, "saveDomain", await getLocale()), field: FIELDS[key] ?? null };
  }
  if (read) readInBackground(row.id, { monitor: row.monitorEnabled });
  revalidatePath("/domini");
  revalidatePath(`/domini/${row.id}`);
  revalidatePath("/clienti/[id]", "page");
  revalidatePath("/rinnovi");
  return { ok: true, id: row.id };
}

/** `warn`: the action worked but the news is bad (site down): shown as a warning toast. */
export type DomainActionResult = { ok: true; message: string; warn?: boolean } | { ok: false; error: string };

/** "Elimina": the operator types the domain name; checked here too, not only in the browser. */
export async function deleteDomainAction(id: string, typedName: string): Promise<DomainActionResult> {
  await requireUser();
  if (typeof id !== "string" || typeof typedName !== "string") return { ok: false, error: await invalidRequest() };
  const db = getDb();
  const t = await getT(calendarDomain);
  const d = getDomain(db, id);
  if (!d) return { ok: true, message: t("actions.deletedAgain") };
  const typed = typedName.trim().toLowerCase();
  if (typed !== d.name && typed !== displayDomainName(d.name)) {
    return { ok: false, error: t("actions.nameMismatch") };
  }
  deleteDomain(db, id);
  revalidatePath("/domini");
  revalidatePath("/clienti/[id]", "page");
  revalidatePath("/rinnovi");
  return { ok: true, message: t("actions.deletedNamed", { name: d.name }) };
}

/** "Aggiorna dati WHOIS": waits for the lookup and reports what happened. */
export async function refreshWhoisAction(id: string): Promise<DomainActionResult> {
  await requireUser();
  if (typeof id !== "string" || !id) return { ok: false, error: await invalidRequest() };
  try {
    const row = await refreshDomainWhois(getDb(), id, { now: () => new Date() });
    revalidatePath(`/domini/${id}`);
    revalidatePath("/domini");
    const t = await getT(calendarDomain);
    if (!row) return { ok: false, error: t("actions.notFound") };
    if (row.whoisError) return { ok: false, error: localizeStoredError(row.whoisError, await getLocale()) };
    return { ok: true, message: t("actions.whoisDone") };
  } catch (e) {
    return { ok: false, error: userMessage(e, "refreshWhois", await getLocale()) };
  }
}

const SITE_TEXT = { online: "actions.siteOnline", errore: "actions.siteError", offline: "actions.siteOffline" } as const;

/** "Controlla ora": one uptime check, waited for. */
export async function checkNowAction(id: string): Promise<DomainActionResult> {
  await requireUser();
  if (typeof id !== "string" || !id) return { ok: false, error: await invalidRequest() };
  try {
    const row = await checkDomainNow(getDb(), id, getDeps());
    revalidatePath(`/domini/${id}`);
    revalidatePath("/domini");
    const t = await getT(calendarDomain);
    if (!row) return { ok: false, error: t("actions.notFound") };
    if (!row.siteStatus) return { ok: false, error: t("actions.checkFailed") };
    return { ok: true, warn: row.siteStatus !== "online", message: `${t(SITE_TEXT[row.siteStatus])}${row.siteError ? `: ${row.siteError}` : ""}` };
  } catch (e) {
    return { ok: false, error: userMessage(e, "checkDomainNow", await getLocale()) };
  }
}
