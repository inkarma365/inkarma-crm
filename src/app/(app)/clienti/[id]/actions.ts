"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import { emptyAddressParts, type AddressParts } from "@/domain/address";
import { getLocale, getT } from "@/i18n/server";
import customersPages from "@/i18n/messages/customers-pages";
import { requireUser } from "@/lib/session";
import { confirmCustomerContact, customerFormInput, updateCustomer, type CustomerInput } from "@/server/customers";
import { userMessage } from "@/server/errors";

export type CustomerFormField =
  | "kind"
  | "name"
  | "companyName"
  | "taxCode"
  | "phone"
  | "email"
  | "address"
  | "addressParts"
  | "notes"
  | "privacyAccepted";

/** `addressField`: the invalid part of the structured address when `field` is "addressParts". */
export type UpdateCustomerResult =
  | { ok: true }
  | { ok: false; error: string; field: CustomerFormField | null; addressField?: keyof AddressParts };

const FIELDS = new Set<string>(["kind", "name", "companyName", "taxCode", "phone", "email", "address", "addressParts", "notes", "privacyAccepted"]);
const ADDRESS_FIELDS = new Set<string>(Object.keys(emptyAddressParts()));

/**
 * "Modifica cliente" (customer page and job header). Every field of the customer, Italian
 * validation from customerInput; the privacy checkbox, when changed, sets the consent date (kept
 * if already set) or revokes it. Messages already sent are not touched: a new email or phone is used from
 * the next message on.
 */
export async function updateCustomerAction(customerId: string, raw: CustomerInput): Promise<UpdateCustomerResult> {
  await requireUser();
  const t = await getT(customersPages);
  if (typeof customerId !== "string" || !customerId || customerId.length > 100 || typeof raw !== "object" || raw === null) {
    return { ok: false, error: t("errors.invalidRequest"), field: null };
  }
  // only known fields, only strings / boolean / the address object (checked strictly by zod): the
  // client object is untrusted; privacyAccepted absent (checkbox untouched) keeps whatever consent
  // is recorded now
  const input = customerFormInput(raw);
  try {
    updateCustomer(getDb(), customerId, input);
  } catch (e) {
    const path = e instanceof ZodError ? (e.issues[0]?.path ?? []).map(String) : [];
    const field = FIELDS.has(path[0] ?? "") ? (path[0] as CustomerFormField) : null;
    const sub = field === "addressParts" && ADDRESS_FIELDS.has(path[1] ?? "") ? (path[1] as keyof AddressParts) : undefined;
    return { ok: false, error: userMessage(e, "updateCustomer", await getLocale()), field, ...(sub ? { addressField: sub } : {}) };
  }
  revalidatePath(`/clienti/${customerId}`);
  revalidatePath("/clienti");
  revalidatePath("/progetti/[id]", "page"); // job headers show the contacts
  return { ok: true };
}

/** "Conferma contatti": a person confirms the email and phone an agent set; reminders and sends resume. */
export async function confirmCustomerContactAction(customerId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    confirmCustomerContact(getDb(), customerId, user);
  } catch (e) {
    return { ok: false, error: userMessage(e, "confirmCustomerContact", await getLocale()) };
  }
  revalidatePath(`/clienti/${customerId}`);
  revalidatePath("/rinnovi");
  revalidatePath("/approvazioni");
  return { ok: true };
}
