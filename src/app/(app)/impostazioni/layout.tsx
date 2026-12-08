import type { Metadata } from "next";
import { getT } from "@/i18n/server";
import settingsShared from "@/i18n/messages/settings-shared";
import { SettingsNav } from "@/components/settings/settings-nav";
import { PageHeader } from "@/components/shell/page-header";
import { requireAdmin } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(settingsShared);
  return { title: t("layout.title") };
}

/**
 * Admin-only area. The layout check is UX only (layouts are not a data boundary): every page,
 * action and route below calls `requireAdmin()` itself.
 */
export default async function ImpostazioniLayout({ children }: LayoutProps<"/impostazioni">) {
  await requireAdmin();
  const t = await getT(settingsShared);
  return (
    <>
      <PageHeader title={t("layout.header")} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <aside className="min-w-0 md:sticky md:top-4 md:self-start">
          <SettingsNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}
