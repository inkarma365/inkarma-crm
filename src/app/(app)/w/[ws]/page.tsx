import { notFound, redirect } from "next/navigation";
import { WORKSPACES, isWorkspace } from "@/domain/catalog";
import { legacyListHref } from "@/domain/paths";

/** Old work-line URL (`/w/web`, `/w/mkt`): now the project list filtered by the matching category. Other params are kept. */
export default async function LegacyWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ ws: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ws } = await params;
  if (!isWorkspace(ws)) notFound();
  redirect(legacyListHref(WORKSPACES[ws].categoryId, await searchParams));
}
