"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import type { CustomerFormField } from "@/app/(app)/clienti/[id]/actions";
import { getDb } from "@/db/client";
import { emptyAddressParts, type AddressParts } from "@/domain/address";
import { getLocale, getT } from "@/i18n/server";
import customersPages from "@/i18n/messages/customers-pages";
import { requireUser } from "@/lib/session";
import { createCustomer, customerFormInput, type CustomerInput } from "@/server/customers";
import { userMessage } from "@/server/errors";

export type CreateCustomerResult =
  | { ok: true; id: string }
  | { ok: false; error: string; field: CustomerFormField | null; addressField?: keyof AddressParts };

const FIELDS = new Set<string>(["kind", "name", "companyName", "taxCode", "phone", "email", "address", "addressParts", "notes", "privacyAccepted"]);
const ADDRESS_FIELDS = new Set<string>(Object.keys(emptyAddressParts()));

/** "Nuovo cliente" on /clienti: same fields and Italian validation as "Modifica cliente". */
export async function createCustomerAction(raw: CustomerInput): Promise<CreateCustomerResult> {
  await requireUser();
  const t = await getT(customersPages);
  if (typeof raw !== "object" || raw === null) return { ok: false, error: t("errors.invalidRequest"), field: null };
  try {
    const c = createCustomer(getDb(), customerFormInput(raw));
    revalidatePath("/clienti");
    return { ok: true, id: c.id };
  } catch (e) {
    const path = e instanceof ZodError ? (e.issues[0]?.path ?? []).map(String) : [];
    const field = FIELDS.has(path[0] ?? "") ? (path[0] as CustomerFormField) : null;
    const sub = field === "addressParts" && ADDRESS_FIELDS.has(path[1] ?? "") ? (path[1] as keyof AddressParts) : undefined;
    return { ok: false, error: userMessage(e, "createCustomer", await getLocale()), field, ...(sub ? { addressField: sub } : {}) };
  }
}
