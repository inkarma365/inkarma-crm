/** Server side of the mail client: the first page of the list and the counters for the URL asked. */
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { isAiConfigured } from "@/server/ai/openrouter";
import { MailNotFoundError } from "@/server/mail/message-access";
import { getCounts, listMessages, type MessagePage } from "@/server/mail/queries";
import { getSettings } from "@/server/settings";
import { MailClient } from "./mail-client";
import { listKey, readUrlState, scopeKey, type MailScope } from "./url-state";

export type MailSearchParams = Record<string, string | string[] | undefined>;

export async function MailScreen({ scope, searchParams }: { scope: MailScope; searchParams: MailSearchParams }) {
  const user = await requireUser();
  const db = getDb();
  const state = readUrlState({
    get: (name) => {
      const value = searchParams[name];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });

  let page: MessagePage;
  try {
    page = listMessages(db, user, {
      ...(scope.kind === "view" ? { view: scope.view } : { accountId: scope.accountId, folderId: scope.folderId ?? undefined }),
      query: state.q.trim() || undefined,
      sort: state.sort,
    });
  } catch (e) {
    if (e instanceof MailNotFoundError) notFound();
    throw e;
  }

  return (
    <MailClient
      key={scopeKey(scope)}
      scope={scope}
      initial={{ key: listKey(scope, state), page }}
      counts={getCounts(db, user)}
      showSummaries={getSettings(db).mail.showSummaries}
      aiConfigured={isAiConfigured()}
      isAdmin={user.role === "admin"}
      now={new Date().getTime()}
    />
  );
}
