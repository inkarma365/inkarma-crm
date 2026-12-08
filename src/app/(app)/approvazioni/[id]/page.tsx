import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionCard } from "@/components/approvals/action-card";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getActionFor } from "@/server/api/approvals";
import { describeAction } from "@/server/api/approvals-view";

export const metadata: Metadata = { title: "Richiesta · inKarma CRM" };

/** One request (the push notification and the "Oggi" card link here). Not found for who may not decide it. */
export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  const db = getDb();
  const row = getActionFor(db, me.id, id.slice(0, 100));
  if (!row) notFound();
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Richiesta dell'agente"
        actions={
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/approvazioni">
              <ArrowLeft aria-hidden />
              <span className="max-sm:sr-only">Tutte le richieste</span>
            </Link>
          </Button>
        }
      />
      <ul>
        <ActionCard view={describeAction(db, row, new Date())} canDecide />
      </ul>
    </div>
  );
}
