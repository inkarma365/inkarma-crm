import { z } from "@/lib/zod-it";
import { count, desc, eq, inArray, max, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job } from "@/db/schema";
import { customerAddressSchema, formatAddress, isAddressEmpty, type AddressParts } from "@/domain/address";
import { nationalDigits, phoneDigits } from "@/domain/phone";
import { userError } from "@/server/errors";
import msg from "@/i18n/messages/server-core";
import { vmsg } from "@/i18n/zod";

export type Customer = typeof customer.$inferSelect;

const opt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

export const customerInput = z
  .object({
    kind: z.enum(["privato", "azienda"]).default("privato"),
    name: z.string().trim().min(1, vmsg(msg, "customers.nameRequired")),
    companyName: opt,
    taxCode: opt,
    phone: opt,
    email: z
      .union([z.literal(""), z.string().trim().email(vmsg(msg, "validation.emailInvalid"))])
      .optional()
      .transform((v) => (v ? v : undefined)),
    /** Free text: kept only on legacy customers without `addressParts` (see toRow). */
    address: opt,
    /**
     * Structured address. Absent = keep the stored one (callers that do not know it); null or an
     * empty address = none; otherwise the server derives `address` from it.
     */
    addressParts: customerAddressSchema
      .nullable()
      .optional()
      .transform((p) => (p === undefined ? undefined : isAddressEmpty(p) ? null : p)),
    notes: opt,
    privacyAccepted: z.boolean().optional(),
  })
  .refine((v) => !!v.phone || !!v.email, {
    message: vmsg(msg, "customers.contactRequired"),
    path: ["phone"],
  })
  .refine((v) => v.kind !== "azienda" || !!v.companyName, {
    message: vmsg(msg, "customers.companyRequired"),
    path: ["companyName"],
  });
export type CustomerInput = z.input<typeof customerInput>;
export type ParsedCustomerInput = z.output<typeof customerInput>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * The "Modifica cliente" payload from the browser (untrusted): only known fields, only strings, and
 * `privacyAccepted` only when it is a real boolean. The dialog sends it only when the operator
 * changed the checkbox, so a form opened before the customer signed never revokes the consent
 * recorded meanwhile (absent = keep, see updateCustomer).
 */
export function customerFormInput(raw: unknown): CustomerInput {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const input: CustomerInput = { kind: r.kind === "azienda" ? "azienda" : "privato", name: str(r.name) ?? "" };
  for (const k of ["companyName", "taxCode", "phone", "email", "address", "notes"] as const) {
    const v = str(r[k]);
    if (v !== undefined) input[k] = v;
  }
  // an object or null; its keys and types are checked strictly by customerAddressSchema
  if (r.addressParts === null || (typeof r.addressParts === "object" && !Array.isArray(r.addressParts))) {
    input.addressParts = r.addressParts as AddressParts | null;
  }
  if (typeof r.privacyAccepted === "boolean") input.privacyAccepted = r.privacyAccepted;
  return input;
}

/**
 * Row values. With a structured address, `address` is always its formatted text (receipts,
 * signature and the customer page keep reading `address`); without one, the free text is kept as
 * typed (legacy customers, shown as "Da completare" when shipping). `prevParts`: the stored
 * address, used when the input does not carry `addressParts`.
 */
function toRow(i: ParsedCustomerInput, prevParts: AddressParts | null = null) {
  const parts = i.addressParts === undefined ? prevParts : i.addressParts;
  return {
    kind: i.kind,
    name: i.name,
    companyName: i.companyName ?? null,
    taxCode: i.taxCode ?? null,
    phone: i.phone ?? null,
    email: i.email ?? null,
    address: parts ? formatAddress(parts) : (i.address ?? null),
    addressParts: parts,
    notes: i.notes ?? null,
  };
}

export function createCustomer(db: Db, input: CustomerInput, now: Date = new Date()): Customer {
  const i = customerInput.parse(input);
  return db
    .insert(customer)
    .values({
      id: crypto.randomUUID(),
      ...toRow(i),
      privacyAcceptedAt: i.privacyAccepted ? now : null,
      createdAt: now,
    })
    .returning()
    .get();
}

export function updateCustomer(db: Db, id: string, input: CustomerInput, now: Date = new Date()): Customer {
  const i = customerInput.parse(input);
  const prev = db.select().from(customer).where(eq(customer.id, id)).get();
  if (!prev) throw userError(msg, "notFound.customer");
  const row = db
    .update(customer)
    .set({
      ...toRow(i, prev.addressParts ?? null),
      privacyAcceptedAt: i.privacyAccepted === undefined ? prev.privacyAcceptedAt : i.privacyAccepted ? (prev.privacyAcceptedAt ?? now) : null,
    })
    .where(eq(customer.id, id))
    .returning()
    .get();
  if (!row) throw userError(msg, "notFound.customer");
  return row;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Ids of the customers whose phone contains the digits of `q`. Both sides are compared on digits
 * only (any separator, unicode dash or extension text ignored), with and without the Italian
 * prefix, so "+39 347 123" finds "347 123 4567" and "4567" finds "+39 347 123 4567".
 * Matching runs in JS because SQLite has no regex replace; the customer list is small.
 */
export function customerIdsByPhone(db: Db, q: string): string[] {
  const all = phoneDigits(q);
  const national = nationalDigits(q);
  if (!all) return [];
  return db
    .select({ id: customer.id, phone: customer.phone })
    .from(customer)
    .where(sql`${customer.phone} is not null`)
    .all()
    .filter(
      ({ phone }) =>
        phoneDigits(phone!).includes(all) || (national.length > 0 && nationalDigits(phone!).includes(national)),
    )
    .map((r) => r.id);
}

/** Search by name, company name, email and phone digits. */
export function findCustomers(db: Db, q: string, limit = 10): Customer[] {
  const term = q.trim();
  if (!term) return [];
  const pat = `%${escapeLike(term)}%`;
  const conds = [
    sql`${customer.name} like ${pat} escape '\\'`,
    sql`${customer.companyName} like ${pat} escape '\\'`,
    sql`${customer.email} like ${pat} escape '\\'`,
  ];
  if (phoneDigits(term).length >= 3) {
    const ids = customerIdsByPhone(db, term);
    if (ids.length) conds.push(inArray(customer.id, ids));
  }
  return db
    .select()
    .from(customer)
    .where(or(...conds))
    .orderBy(desc(customer.createdAt), customer.name)
    .limit(limit)
    .all();
}

export type CustomerListRow = Customer & { jobCount: number; openJobs: number; lastJobAt: Date | null };

/**
 * Customers page: the most recent customers (or the `findCustomers` matches for `q`)
 * with project counts across both work lines.
 */
export function listCustomers(db: Db, q = "", limit = 100): CustomerListRow[] {
  const list = q.trim()
    ? findCustomers(db, q, limit)
    : db.select().from(customer).orderBy(desc(customer.createdAt), customer.name).limit(limit).all();
  if (list.length === 0) return [];
  const stats = db
    .select({
      customerId: job.customerId,
      jobCount: count(),
      openJobs: sql<number>`sum(case when ${job.status} in ('chiuso', 'annullato') then 0 else 1 end)`,
      lastJobAt: max(job.createdAt),
    })
    .from(job)
    .where(
      inArray(
        job.customerId,
        list.map((c) => c.id),
      ),
    )
    .groupBy(job.customerId)
    .all();
  const by = new Map(stats.map((s) => [s.customerId, s]));
  return list.map((c) => {
    const s = by.get(c.id);
    return { ...c, jobCount: s?.jobCount ?? 0, openJobs: Number(s?.openJobs ?? 0), lastJobAt: s?.lastJobAt ?? null };
  });
}
