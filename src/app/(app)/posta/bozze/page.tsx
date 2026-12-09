import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import mailDesk from "@/i18n/messages/mail-desk";
import { getT } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { listDrafts, type DraftView } from "@/server/mail/drafts";
import { OWN_DRAFTS } from "@/server/mail/queries";
import { DraftsList, type DraftRowData } from "./drafts-list";

/** A composer opened and left without typing anything: not worth listing (purged after a day). */
const isEmptyNewDraft = (d: DraftView) =>
  d.kind === "nuova" &&
  d.status === "bozza" &&
  !d.subject.trim() &&
  !d.body.trim() &&
  !d.to.length &&
  !d.cc.length &&
  !d.bcc.length &&
  !d.attachments.length;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mailDesk))("meta.drafts") };
}

/**
 * Drafts a person left open, sends scheduled for later and failed sends, in every mailbox the user
 * sees. Without it a new email closed before sending could not be found again (AI drafts waiting for
 * approval live in «Da approvare»).
 */
export default async function BozzePage() {
  const t = await getT(mailDesk);
  const user = await requireUser();
  const drafts = listDrafts(getDb(), user, { status: [...OWN_DRAFTS] }).filter((d) => !isEmptyNewDraft(d));
  const rows: DraftRowData[] = drafts.map((d) => ({
    id: d.id,
    kind: d.kind,
    status: d.status,
    subject: d.subject,
    to: d.to.map((a) => a.name || a.address),
    error: d.error,
    sendAt: d.sendAt?.getTime() ?? null,
    updatedAt: d.updatedAt.getTime(),
    account: { name: d.account.name, color: d.account.color, monogram: d.account.monogram },
  }));
  return (
    <div className="space-y-5">
      <PageHeader
        title={t("drafts.title")}
        description={t("drafts.description")}
        actions={
          <Button asChild variant="outline" className="h-11 md:h-8">
            <Link href="/posta">
              <ChevronLeft aria-hidden />
              {t("drafts.back")}
            </Link>
          </Button>
        }
      />
      <DraftsList rows={rows} />
    </div>
  );
}
