import { AssistanceSettings } from "@/components/tickets/staff/settings-editor";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { isAiConfigured } from "@/server/ai/openrouter";
import { listAccounts } from "@/server/mail/accounts";
import { ticketConfig } from "@/server/tickets/core";
import { listBlocks, listCanned, ticketAssignees } from "@/server/tickets/staff";

export default async function AssistenzaSettingsPage() {
  const admin = await requireAdmin();
  const db = getDb();
  const config = ticketConfig(db);
  const accounts = listAccounts(db, admin);

  const warnings: string[] = [];
  if (!isAiConfigured()) warnings.push("Manca la chiave dell'assistente (OpenRouter): lo smistamento e le bozze AI non funzionano finché non la imposti sul server.");
  if (config.account && !config.account.aiEnabled) warnings.push("L'assistente è spento sulla casella di supporto: attivalo nelle impostazioni della Posta per usare smistamento e bozze.");
  if (config.settings.enabled && !config.ready) warnings.push("L'assistenza è attiva ma non pronta: controlla che la casella di supporto esista e sia attiva.");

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
