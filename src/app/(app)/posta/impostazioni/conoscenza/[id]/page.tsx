import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { KbEditor } from "@/components/mail/settings/kb-editor";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import messages from "@/i18n/messages/mailset-navigation";
import { requireAdmin } from "@/lib/session";
import { listKbDocs } from "@/server/ai/kb";
import { listAccounts } from "@/server/mail/accounts";

/** `nuovo` opens an empty editor. */
export default async function DocumentoPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const t = await getT(messages);
  const { id } = await params;
  const db = getDb();
  const doc = id === "nuovo" ? null : listKbDocs(db, admin).find((d) => d.id === id);
  // unknown or just deleted
  if (doc === undefined) redirect("/posta/impostazioni/conoscenza");

  return (
    <div className="space-y-3">
      <Button asChild variant="ghost" className="h-11 -ml-2 md:h-8">
        <Link href="/posta/impostazioni/conoscenza">
          <ChevronLeft aria-hidden />
          {t("allDocuments")}
        </Link>
      </Button>
      <KbEditor
        key={doc?.id ?? "nuovo"}
        docId={doc?.id ?? null}
        accounts={listAccounts(db, admin).map((a) => ({ id: a.id, name: a.name, color: a.color, monogram: a.monogram }))}
        initial={
          doc
            ? { title: doc.title, content: doc.content, scope: doc.scope, accountIds: doc.accountIds, enabled: doc.enabled }
            : { title: "", content: "", scope: "globale", accountIds: [], enabled: true }
        }
      />
    </div>
  );
}
