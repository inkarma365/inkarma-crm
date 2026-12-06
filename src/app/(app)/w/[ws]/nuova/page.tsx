import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { customer, job } from "@/db/schema";
import { IntakeForm, type IntakePrefill } from "@/components/intake/intake-form";
import { WS_DOT } from "@/components/shell/nav-items";
import { isWorkspace, WORKSPACES, type Workspace } from "@/domain/catalog";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { toCustomerOption } from "@/server/intake";

/** `/w/<ws>/nuova?da=<jobId>`: customer and linked project pre-filled ("Crea progetto collegato"). */
function loadPrefill(da: string | undefined, workspace: Workspace): IntakePrefill | undefined {
  if (!da) return undefined;
  const row = getDb()
    .select({ job: { id: job.id, code: job.code }, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, da))
    .get();
  if (!row) return undefined;
  return {
    customer: toCustomerOption(row.customer),
    linkedJob: row.job,
    ...(workspace === "web" ? { projectType: "manutenzione" } : {}),
  };
}

export default async function NuovaPage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { ws } = await params;
  if (!isWorkspace(ws)) notFound();
  const workspace = ws as Workspace;
  const { da } = await searchParams;
  const prefill = typeof da === "string" ? loadPrefill(da, workspace) : undefined;
  return (
    <>
      <div className="mx-auto mb-5 max-w-3xl md:mb-6">
        <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-semibold tracking-tight">
          Nuovo progetto
          <span className="sr-only"> — </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium text-muted-foreground">
            <span className={cn("size-2 rounded-full", WS_DOT[workspace])} aria-hidden />
            {WORKSPACES[workspace].label}
          </span>
        </h1>
      </div>
      <IntakeForm workspace={workspace} userId={user.id} prefill={prefill} />
    </>
  );
}
