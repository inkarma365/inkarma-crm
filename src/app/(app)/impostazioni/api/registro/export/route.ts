import { getDb } from "@/db/client";
import { getLocale } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { auditCsv } from "@/server/api/admin";
import { auditFiltersFrom } from "../filters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → the audit log (same filters as the page) as CSV, cells starting with = + - @ neutralized. Admin only. */
export async function GET(req: Request) {
  await requireAdmin();
  const csv = auditCsv(getDb(), auditFiltersFrom(new URL(req.url).searchParams), await getLocale());
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="registro-api.csv"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
