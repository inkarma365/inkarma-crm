import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MailSettingsNav } from "@/components/mail/settings/mail-settings-nav";
import { PageHeader } from "@/components/shell/page-header";
import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import { requireAdmin } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(messages);
  return { title: t("settingsTitle") };
}

/** Admin-only; every page and action below calls `requireAdmin()` itself too. */
export default async function PostaImpostazioniLayout({ children }: { children: ReactNode }) {
  await requireAdmin();
  const t = await getT(messages);
  return (
    <>
      <PageHeader title={t("settingsHeading")} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <aside className="min-w-0 md:sticky md:top-4 md:self-start">
          <MailSettingsNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}
