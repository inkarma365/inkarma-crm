import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionCard } from "@/components/approvals/action-card";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import messages from "@/i18n/messages/approvals";
import { getLocale, getT } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { requireUser } from "@/lib/session";
import { getActionFor } from "@/server/api/approvals";
import { describeAction } from "@/server/api/approvals-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(messages))("meta.detail") };
}

/** One request (the push notification and the "Oggi" card link here). Not found for who may not decide it. */
export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  const db = getDb();
  const row = getActionFor(db, me.id, id.slice(0, 100));
  if (!row) notFound();
  const locale = await getLocale();
  const t = tFor(messages, locale);
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title={t("detailTitle")}
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/approvazioni">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">{t("allRequests")}</span>
            </Link>
          </Button>
        }
      />
      <ul>
        <ActionCard view={describeAction(db, row, new Date(), locale)} canDecide />
      </ul>
    </div>
  );
}
