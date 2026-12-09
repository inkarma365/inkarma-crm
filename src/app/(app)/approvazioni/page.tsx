import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { ActionCard } from "@/components/approvals/action-card";
import { PageHeader } from "@/components/shell/page-header";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { getDb } from "@/db/client";
import messages from "@/i18n/messages/approvals";
import { getLocale, getT } from "@/i18n/server";
import { tFor } from "@/i18n/translate";
import { requireUser } from "@/lib/session";
import { listActionsFor } from "@/server/api/approvals";
import { describeActions } from "@/server/api/approvals-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(messages))("meta.list") };
}

/**
 * What an agent asked to send to third parties and a person must approve first: quotes, project
 * sheets, status notices (the project's assignees and admins) and public shares (admins). Waiting
 * requests first, then what was decided in the last 30 days (a failed one shows why).
 */
export default async function ApprovalsPage() {
  const me = await requireUser();
  const locale = await getLocale();
  const t = tFor(messages, locale);
  const db = getDb();
  const now = new Date();
  const { pending, recent } = listActionsFor(db, me.id, now);
  const views = describeActions(db, [...pending, ...recent], now, locale);
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title={t("title")}
        description={pending.length ? t.plural("waiting", pending.length) : t("nothing")}
      />
      {views.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("emptyText")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-4" aria-label={t("listLabel")}>
          {views.map((v) => (
            <ActionCard key={v.id} view={v} canDecide />
          ))}
        </ul>
      )}
    </div>
  );
}
