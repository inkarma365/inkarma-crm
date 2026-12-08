import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { customer, job } from "@/db/schema";
import { IntakeForm, type IntakePrefill } from "@/components/intake/intake-form";
import { requireUser } from "@/lib/session";
import { listCategories, loadJobCatalog } from "@/server/categories";
import { toCustomerOption } from "@/server/intake";
import { getT } from "@/i18n/server";
import jobsEdit from "@/i18n/messages/jobs-edit";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(jobsEdit);
  return { title: t("new.meta") };
}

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
  const t = await getT(jobsEdit);
  const { da } = await searchParams;
  const catalog = listCategories(getDb(), { locale: user.locale });
  const prefill = typeof da === "string" ? loadPrefill(da, new Set(catalog.map((c) => c.id))) : undefined;
  return (
    <>
      <div className="mx-auto mb-5 max-w-3xl md:mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("new.title")}</h1>
      </div>
      <IntakeForm catalog={catalog} userId={user.id} prefill={prefill} />
    </>
  );
}
