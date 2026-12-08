import { notFound, redirect } from "next/navigation";
import { isWorkspace } from "@/domain/catalog";

/** Old intake URL (`/w/<ws>/nuova?da=<jobId>`): now `/progetti/nuovo`. */
export default async function LegacyNuovaPage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ws } = await params;
  if (!isWorkspace(ws)) notFound();
  const { da } = await searchParams;
  redirect(typeof da === "string" && da ? `/progetti/nuovo?da=${encodeURIComponent(da)}` : "/progetti/nuovo");
}
