"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { parseEuro } from "@/domain/money";
import { getLocale, getT } from "@/i18n/server";
import customersDocuments from "@/i18n/messages/customers-documents";
import { requireUser } from "@/lib/session";
import { deleteCustomerDocument, updateCustomerDocument } from "@/server/customer-documents";
import { userMessage } from "@/server/errors";
import { customerDocument } from "@/db/schema";
import { eq } from "drizzle-orm";

export type DocumentActionResult = { ok: true } | { ok: false; error: string };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

function refresh(id: string) {
  const row = getDb().select({ customerId: customerDocument.customerId }).from(customerDocument).where(eq(customerDocument.id, id)).get();
  if (row) revalidatePath(`/clienti/${row.customerId}`);
}

/** Edit the metadata of a document (the file never changes). `amount` is the euro text typed by the operator. */
export async function updateDocumentAction(id: string, raw: unknown): Promise<DocumentActionResult> {
  await requireUser();
  const t = await getT(customersDocuments);
  if (!isId(id) || typeof raw !== "object" || raw === null) return { ok: false, error: t("errors.invalidRequest") };
  const r = raw as Record<string, unknown>;
  const amount = str(r.amount)?.trim();
  let amountCents: number | null = null;
  if (amount) {
    amountCents = parseEuro(amount);
    if (amountCents === null) return { ok: false, error: t("errors.invalidAmount") };
  }
  try {
    updateCustomerDocument(getDb(), id, {
      category: str(r.category) as never,
      title: str(r.title) ?? "",
      docDate: str(r.docDate),
      amountCents,
      quoteStatus: (str(r.quoteStatus) || undefined) as never,
      notes: str(r.notes),
    });
    refresh(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "updateDocument", await getLocale()) };
  }
}

/** Delete the row and the file; the confirmation is asked by the UI. */
export async function deleteDocumentAction(id: string): Promise<DocumentActionResult> {
  await requireUser();
  const t = await getT(customersDocuments);
  if (!isId(id)) return { ok: false, error: t("errors.invalidRequest") };
  try {
    const row = getDb().select({ customerId: customerDocument.customerId }).from(customerDocument).where(eq(customerDocument.id, id)).get();
    deleteCustomerDocument(getDb(), id);
    if (row) revalidatePath(`/clienti/${row.customerId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "deleteDocument", await getLocale()) };
  }
}
