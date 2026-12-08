import type { Metadata } from "next";
import { NewsList } from "@/components/news/news-list";
import { PageHeader } from "@/components/shell/page-header";
import { localizedNews } from "@/i18n/news-hr";
import { getLocale, getT } from "@/i18n/server";
import shellNews from "@/i18n/messages/shell-news";
import { requireUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(shellNews);
  return { title: t("page.metaTitle") };
}

export default async function NovitaPage() {
  const user = await requireUser();
  const t = await getT(shellNews);
  const locale = await getLocale();
  return (
    <>
      <PageHeader title={t("page.title")} description={t("page.description")} />
      <div className="max-w-2xl rounded-xl border bg-card p-4 text-card-foreground md:p-6">
        <NewsList releases={localizedNews(user.role, locale)} locale={locale} />
      </div>
    </>
  );
}
