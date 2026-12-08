import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { customer, job } from "@/db/schema";
import { IntakeForm, type IntakePrefill } from "@/components/intake/intake-form";
import { requireUser } from "@/lib/session";
import { listCategories, loadJobCatalog } from "@/server/categories";
import { toCustomerOption } from "@/server/intake";

export const metadata: Metadata = { title: "Nuovo progetto · inKarma CRM" };

/** `/progetti/nuovo?da=<jobId>`: customer, linked project and categories of that project pre-filled ("Crea progetto collegato"). */
function loadPrefill(da: string, activeCategoryIds: ReadonlySet<string>): IntakePrefill | undefined {
  const db = getDb();
  const row = db
    .select({ job: { id: job.id, code: job.code }, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, da))
    .get();
  if (!row) return undefined;
  return {
    customer: toCustomerOption(row.customer),
    linkedJob: row.job,
    categoryIds: loadJobCatalog(db, da).categories.map((c) => c.id).filter((id) => activeCategoryIds.has(id)),
  };
}

export default async function NuovaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const { da } = await searchParams;
  const catalog = listCategories(getDb());
  const prefill = typeof da === "string" ? loadPrefill(da, new Set(catalog.map((c) => c.id))) : undefined;
  return (
    <>
      <div className="mx-auto mb-5 max-w-3xl md:mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Nuovo progetto</h1>
      </div>
      <IntakeForm catalog={catalog} userId={user.id} prefill={prefill} />
    </>
  );
}
