import type { Metadata } from "next";
import { SettingsNav } from "@/components/settings/settings-nav";
import { PageHeader } from "@/components/shell/page-header";
import { requireAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Impostazioni · inKarma CRM" };

/**
 * Admin-only area. The layout check is UX only (layouts are not a data boundary): every page,
 * action and route below calls `requireAdmin()` itself.
 */
export default async function ImpostazioniLayout({ children }: LayoutProps<"/impostazioni">) {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Impostazioni" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <aside className="min-w-0 md:sticky md:top-4 md:self-start">
          <SettingsNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}
