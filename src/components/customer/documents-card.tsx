import { FolderOpen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import customersCards from "@/i18n/messages/customers-cards";
import { listCustomerDocuments } from "@/server/customer-documents";
import { DocumentList, type DocumentRow } from "./document-list";
import { DocumentUploadDialog } from "./document-upload-dialog";

/** Customer page: quotes, contracts, offers and invoices uploaded for this customer. */
export async function CustomerDocumentsCard({ customerId }: { customerId: string }) {
  const t = await getT(customersCards);
  const docs: DocumentRow[] = listCustomerDocuments(getDb(), customerId).map((d) => ({
    id: d.id,
    category: d.category,
    title: d.title,
    docDate: d.docDate,
    amountCents: d.amountCents,
    quoteStatus: d.quoteStatus,
    notes: d.notes,
    originalName: d.originalName,
    ext: d.path.split(".").pop() ?? "",
    size: d.size,
  }));
  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle>
          {t("documents.title")} <span className="font-normal text-muted-foreground">· {docs.length}</span>
        </CardTitle>
        <DocumentUploadDialog customerId={customerId} />
      </CardHeader>
      <CardContent>
        {docs.length === 0 ? (
          <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center">
            <FolderOpen className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">{t("documents.empty")}</p>
            <p className="max-w-xs text-sm text-muted-foreground">{t("documents.emptyHint")}</p>
          </div>
        ) : (
          <DocumentList docs={docs} />
        )}
      </CardContent>
    </Card>
  );
}
