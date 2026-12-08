import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getT } from "@/i18n/server";
import filesPages from "@/i18n/messages/files-pages";
import { TransferWizard } from "@/components/files/transfer-wizard";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/session";
import { configuredStorages } from "@/server/files/storage";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(filesPages))("meta.transfer") };
}

/** WeTransfer-style: choose files, fill in the details, send. The files go to Trasferimenti/<date>-<title>-<id>/. */
export default async function TrasferimentoPage() {
  await requireUser();
  const t = await getT(filesPages);
  return (
    <>
      <PageHeader
        title={t("transfer.title")}
        description={t("transfer.description")}
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/file">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">{t("transfer.back")}</span>
            </Link>
          </Button>
        }
      />
      <div className="mx-auto max-w-2xl">
        <TransferWizard storages={configuredStorages()} nowIso={new Date().toISOString()} />
      </div>
    </>
  );
}
