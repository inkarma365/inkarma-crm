import type { Metadata } from "next";
import { NewsList } from "@/components/news/news-list";
import { PageHeader } from "@/components/shell/page-header";
import { newsFor } from "@/domain/news";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Novità · inKarma CRM" };

export default async function NovitaPage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader title="Novità" description="Cosa è cambiato nel CRM, in parole semplici." />
      <div className="max-w-2xl rounded-xl border bg-card p-4 text-card-foreground md:p-6">
        <NewsList releases={newsFor(user.role)} />
      </div>
    </>
  );
}
