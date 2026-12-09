import type { Metadata } from "next";
import Link from "next/link";
import { AccountsCard } from "@/components/settings/api/accounts-card";
import { ApiSwitchCard } from "@/components/settings/api/api-switch-card";
import { KeysCard, type KeyView } from "@/components/settings/api/keys-card";
import { getDb } from "@/db/client";
import messages from "@/i18n/messages/api-settings";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/session";
import { listApiKeys, listMailboxes, serviceMailAccess } from "@/server/api/admin";
import { DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_DAYS } from "@/server/api/keys";
import { DEFAULT_QUOTAS } from "@/server/api/quota";
import { listServiceAccounts } from "@/server/api/service-accounts";
import { getSettings } from "@/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(messages))("meta.page") };
}

export default async function ApiSettingsPage() {
  await requireAdmin();
  const t = await getT(messages);
  const db = getDb();
  const keys = listApiKeys(db, new Date());
  const access = serviceMailAccess(db);
  const accounts = listServiceAccounts(db).map((a) => ({
    id: a.id,
    name: a.name,
    active: a.active,
    keys: keys.filter((k) => k.userId === a.id && k.status === "active").length,
    mailboxIds: access.get(a.id) ?? [],
  }));
  const mailboxes = listMailboxes(db).map((m) => ({ id: m.accountId, name: m.accountName, email: m.email }));
  // an explicit projection: nothing but what the cards show reaches the browser
  const views: KeyView[] = keys.map((k) => ({
    id: k.id,
    name: k.name,
    note: k.note,
    keyId: k.keyId,
    accountName: k.accountName,
    scopes: k.scopes,
    preset: k.preset,
    allowedCidrs: k.allowedCidrs,
    quotas: k.quotas,
    usage: k.usage,
    createdByName: k.createdByName,
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    lastUsedAt: k.lastUsedAt,
    lastUsedIp: k.lastUsedIp,
    revokedAt: k.revokedAt,
    revokedByName: k.revokedByName,
    status: k.status,
    calls24h: k.calls24h,
    errors24h: k.errors24h,
  }));
  return (
    <div className="grid gap-5">
      <ApiSwitchCard enabled={getSettings(db).api.enabled} envDisabled={process.env.API_DISABLED === "1"} />
      <AccountsCard accounts={accounts} mailboxes={mailboxes} />
      <KeysCard keys={views} accounts={accounts} defaults={DEFAULT_QUOTAS} defaultDays={DEFAULT_EXPIRY_DAYS} maxDays={MAX_EXPIRY_DAYS} />
      <p className="text-sm text-muted-foreground">
        <Link href="/impostazioni/api/registro" className="underline underline-offset-2">
          {t("log.allRequests")}
        </Link>
      </p>
    </div>
  );
}
