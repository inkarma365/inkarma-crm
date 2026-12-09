import type { Metadata } from "next";
import { composeContext } from "@/components/mail/compose/context";
import { getDb } from "@/db/client";
import mailDesk from "@/i18n/messages/mail-desk";
import { getT } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { getDraft, listDrafts } from "@/server/mail/drafts";
import { ApprovalDesk } from "./approval-desk";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mailDesk))("meta.approve") };
}

type Params = Promise<Record<string, string | string[] | undefined>>;

/** «Scrivania di approvazione» (UX.md §4). */
export default async function ApprovarePage({ searchParams }: { searchParams: Params }) {
  const user = await requireUser();
  const wanted = (await searchParams).bozza;
  const db = getDb();
  const drafts = listDrafts(db, user, { status: "da_approvare" });
  const first = drafts.find((d) => d.id === wanted) ?? drafts[0];
  return (
    <ApprovalDesk
      context={composeContext(db, user)}
      drafts={drafts}
      first={first ? getDraft(db, user, first.id) : null}
      now={new Date().getTime()}
    />
  );
}
