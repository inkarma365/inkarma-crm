import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { ActionCard } from "@/components/approvals/action-card";
import { PageHeader } from "@/components/shell/page-header";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { listActionsFor } from "@/server/api/approvals";
import { describeActions } from "@/server/api/approvals-view";

export const metadata: Metadata = { title: "Approvazioni · inKarma CRM" };

/**
 * What an agent asked to send to third parties and a person must approve first: quotes, project
 * sheets, status notices (the project's assignees and admins) and public shares (admins). Waiting
 * requests first, then what was decided in the last 30 days (a failed one shows why).
 */
export default async function ApprovalsPage() {
  const me = await requireUser();
  const db = getDb();
  const now = new Date();
  const { pending, recent } = listActionsFor(db, me.id, now);
  const views = describeActions(db, [...pending, ...recent], now);
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Approvazioni"
        description={pending.length ? `${pending.length} ${pending.length === 1 ? "richiesta aspetta" : "richieste aspettano"} una decisione` : "Niente da approvare"}
      />
      {views.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox aria-hidden />
            </EmptyMedia>
            <EmptyTitle>Nessuna richiesta</EmptyTitle>
            <EmptyDescription>Qui compaiono preventivi, schede, avvisi di stato e condivisioni che un agente chiede di inviare ai clienti.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-4" aria-label="Richieste">
          {views.map((v) => (
            <ActionCard key={v.id} view={v} canDecide />
          ))}
        </ul>
      )}
    </div>
  );
}
