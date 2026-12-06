import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { TransferWizard } from "@/components/files/transfer-wizard";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/session";
import { configuredStorages } from "@/server/files/storage";

export const metadata: Metadata = { title: "Nuovo trasferimento · inKarma CRM" };

/** WeTransfer-style: choose files, fill in the details, send. The files go to Trasferimenti/<date>-<title>-<id>/. */
export default async function TrasferimentoPage() {
  await requireUser();
  return (
    <>
      <PageHeader
        title="Nuovo trasferimento"
        description="Carica i file e manda un link a chi vuoi: scade da solo e dopo la scadenza i file vengono eliminati."
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/file">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">Torna ai file</span>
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
