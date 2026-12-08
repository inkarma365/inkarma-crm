import type { Metadata } from "next";
import { DRAFT_KINDS, type DraftKind } from "@/domain/mail/types";
import { requireUser } from "@/lib/session";
import { ComposeScreen } from "./compose-screen";

export const metadata: Metadata = { title: "Scrivi · Posta · inKarma CRM" };

type Params = Promise<Record<string, string | string[] | undefined>>;

const one = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : undefined);

/** The composer as a full page (phones; desktops use the windows at the bottom). */
export default async function ScriviPage({ searchParams }: { searchParams: Params }) {
  await requireUser();
  const params = await searchParams;
  const kind = DRAFT_KINDS.find((k) => k === one(params.tipo)) ?? ("nuova" satisfies DraftKind);
  return (
    <ComposeScreen
      kind={kind}
      accountId={one(params.casella)}
      replyToMessageId={one(params.messaggio)}
      draftId={one(params.bozza)}
    />
  );
}
