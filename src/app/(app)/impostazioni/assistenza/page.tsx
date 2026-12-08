import { AssistanceSettings } from "@/components/tickets/staff/settings-editor";
import { getDb } from "@/db/client";
import { getT } from "@/i18n/server";
import ticketsSettings from "@/i18n/messages/tickets-settings";
import { requireAdmin } from "@/lib/session";
import { isAiConfigured } from "@/server/ai/openrouter";
import { listAccounts } from "@/server/mail/accounts";
import { ticketConfig } from "@/server/tickets/core";
import { listBlocks, listCanned, ticketAssignees } from "@/server/tickets/staff";

export default async function AssistenzaSettingsPage() {
  const admin = await requireAdmin();
  const t = await getT(ticketsSettings);
  const db = getDb();
  const config = ticketConfig(db);
  const accounts = listAccounts(db, admin);

  const warnings: string[] = [];
  if (!isAiConfigured()) warnings.push(t("warnings.noKey"));
  if (config.account && !config.account.aiEnabled) warnings.push(t("warnings.mailboxAiOff"));
  if (config.settings.enabled && !config.ready) warnings.push(t("warnings.notReady"));

  return (
    <AssistanceSettings
      initial={config.settings}
      mailboxes={accounts.map((a) => ({ id: a.id, label: `${a.name} · ${a.email}`, aiEnabled: a.aiEnabled }))}
      users={ticketAssignees(db, admin)}
      warnings={warnings}
      canned={listCanned(db, admin).map((c) => ({ id: c.id, title: c.title, body: c.body }))}
      blocks={listBlocks(db, admin).map((b) => ({ id: b.id, kind: b.kind, value: b.value, note: b.note ?? "" }))}
    />
  );
}
