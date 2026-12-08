import { getLocale, getT } from "@/i18n/server";
import accounts from "@/i18n/messages/mailset-accounts";
import { eq } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Stamp } from "@/components/mail/primitives";
import { DangerZone, SyncNowButton } from "@/components/mail/settings/account-actions";
import { GeneralForm, NotificationsForm, ServerForm } from "@/components/mail/settings/account-forms";
import { AssistantForm } from "@/components/mail/settings/assistant-form";
import { FoldersForm } from "@/components/mail/settings/folders-form";
import { syncSummary } from "@/components/mail/settings/logic";
import { Button } from "@/components/ui/button";
import { getDb, type Db } from "@/db/client";
import { mailFolder } from "@/db/schema";
import { requireAdmin } from "@/lib/session";
import { cn } from "@/lib/utils";
import { listKbDocs } from "@/server/ai/kb";
import { listModels, type ModelInfo } from "@/server/ai/models";
import { listSkills } from "@/server/ai/skills";
import { getAccount, getAccountAccess, listAccounts, type MailAccountPublic } from "@/server/mail/accounts";
import type { MailUser } from "@/server/mail/access";
import { getSettings } from "@/server/settings";
import { listTeam } from "@/server/users";

const TABS = [
  ["generale", "general"],
  ["server", "server"],
  ["assistente", "assistant"],
  ["notifiche", "notifications"],
  ["cartelle", "folders"],
  ["pericolo", "danger"],
] as const;
type Tab = (typeof TABS)[number][0];

const person = (u: { id: string; name: string; email: string }) => ({ id: u.id, name: u.name, email: u.email });

function General({ db, admin, account }: { db: Db; admin: MailUser; account: MailAccountPublic }) {
  const operators = listTeam(db).filter((u) => u.active && u.role !== "admin");
  const rows = new Set(getAccountAccess(db, admin, account.id).map((r) => r.userId));
  return (
    <GeneralForm
      accountId={account.id}
      initial={{
        name: account.name,
        color: account.color,
        monogram: account.monogram,
        displayName: account.displayName,
        signature: account.signature,
        purpose: account.purpose,
      }}
      operators={operators.map(person)}
      access={operators.filter((u) => rows.has(u.id)).map((u) => u.id)}
    />
  );
}

function Notifications({ db, admin, account }: { db: Db; admin: MailUser; account: MailAccountPublic }) {
  const rows = new Map(getAccountAccess(db, admin, account.id).map((r) => [r.userId, r.notify]));
  const people = listTeam(db).filter((u) => u.active && (u.role === "admin" || rows.has(u.id)));
  return (
    <NotificationsForm
      accountId={account.id}
      initial={{
        notifyLevel: account.notifyLevel,
        // an administrator without a row is notified
        notify: Object.fromEntries(people.map((u) => [u.id, rows.get(u.id) ?? u.role === "admin"])),
      }}
      people={people.map((u) => ({ ...person(u), admin: u.role === "admin" }))}
    />
  );
}

async function models(needTools: boolean): Promise<ModelInfo[]> {
  // without the catalogue the pickers become plain text fields
  return listModels({ needTools }).catch(() => []);
}

async function Assistant({ db, admin, account }: { db: Db; admin: MailUser; account: MailAccountPublic }) {
  const [all, withTools] = await Promise.all([models(false), models(true)]);
  const settings = getSettings(db);
  const docs = listKbDocs(db, admin);
  const skills = listSkills(db, admin);
  return (
    <AssistantForm
      accountId={account.id}
      models={all}
      toolModelIds={withTools.map((m) => m.id)}
      defaults={{ draftModel: settings.ai.defaultDraftModel, triageModel: settings.ai.defaultTriageModel }}
      initial={{
        aiEnabled: account.aiEnabled,
        draftModel: account.draftModel,
        triageModel: account.triageModel,
        autoDraft: account.autoDraft,
        spamAction: account.spamAction,
        tone: account.tone,
        language: account.language,
        kbDocIds: docs
          .filter((d) => d.scope === "caselle" && d.accountIds.includes(account.id))
          .map((d) => d.id)
          .sort(),
        skills: Object.fromEntries(
          skills.flatMap((s) => s.accounts.filter((a) => a.accountId === account.id).map((a) => [s.id, a.mode])),
        ),
      }}
      kbDocs={docs.map((d) => ({ id: d.id, title: d.title, chars: d.content.length, global: d.scope === "globale", enabled: d.enabled }))}
      skills={skills.map((s) => ({ id: s.id, title: s.title, description: s.description, enabled: s.enabled }))}
    />
  );
}

export default async function CasellaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ scheda?: string | string[] }>;
}) {
  const t = await getT(accounts);
  const locale = await getLocale();
  const admin = await requireAdmin();
  const [{ id }, { scheda }] = await Promise.all([params, searchParams]);
  const db = getDb();
  // also right after «Elimina dal CRM», while the browser is still on this address
  if (!listAccounts(db, admin).some((a) => a.id === id)) redirect("/posta/impostazioni/caselle");
  const account = getAccount(db, admin, id);
  const tab: Tab = TABS.find(([key]) => key === scheda)?.[0] ?? "generale";
  const sync = syncSummary(account.syncState, account.enabled, new Date(), locale);
  const props = { db, admin, account };

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Button asChild variant="ghost" className="h-11 -ml-2 md:h-8">
          <Link href="/posta/impostazioni/caselle">
            <ChevronLeft aria-hidden />
            {t("page.allAccounts")}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center gap-3">
          <Stamp color={account.color} monogram={account.monogram} name={account.name} size="lg" decorative />
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="truncate text-lg font-semibold tracking-tight">{account.name}</h2>
            <p className="truncate text-sm text-muted-foreground">{account.email}</p>
            <p className={cn("text-xs", sync.tone === "errore" ? "text-destructive" : "text-muted-foreground")}>{sync.label}</p>
          </div>
          <SyncNowButton accountId={account.id} />
          <Button asChild variant="outline" className="h-11 md:h-8">
            <Link href={`/posta/casella/${account.id}`}>{t("page.openMail")}</Link>
          </Button>
        </div>
      </div>

      <nav aria-label={t("page.tabsAria")} className="-mx-1 flex flex-wrap gap-1 border-b pb-2">
        {TABS.map(([key, label]) => (
          <Link
            key={key}
            href={`/posta/impostazioni/caselle/${account.id}?scheda=${key}`}
            aria-current={key === tab ? "page" : undefined}
            className={cn(
              "flex h-11 items-center rounded-lg px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8",
              key === tab ? "bg-muted font-semibold" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {t(`tabs.${label}`)}
          </Link>
        ))}
      </nav>

      {/* keyed: each mailbox starts with its own values */}
      <div key={`${account.id}-${tab}`}>
        {tab === "generale" && <General {...props} />}
        {tab === "server" && (
          <ServerForm
            accountId={account.id}
            initial={{
              email: account.email,
              server: {
                imapHost: account.imapHost,
                imapPort: String(account.imapPort),
                imapSecurity: account.imapSecurity,
                smtpHost: account.smtpHost,
                smtpPort: String(account.smtpPort),
                smtpSecurity: account.smtpSecurity,
                username: account.username,
              },
            }}
          />
        )}
        {tab === "assistente" && <Assistant {...props} />}
        {tab === "notifiche" && <Notifications {...props} />}
        {tab === "cartelle" && (
          <FoldersForm
            accountId={account.id}
            syncDays={account.syncDays}
            folders={db
              .select()
              .from(mailFolder)
              .where(eq(mailFolder.accountId, account.id))
              .all()
              .sort((a, b) => Number(b.specialUse === "inbox") - Number(a.specialUse === "inbox") || a.path.localeCompare(b.path, "it"))
              .map((f) => ({ id: f.id, path: f.path, name: f.name, specialUse: f.specialUse, total: f.total, syncEnabled: f.syncEnabled }))}
          />
        )}
        {tab === "pericolo" && <DangerZone accountId={account.id} name={account.name} enabled={account.enabled} />}
      </div>
    </div>
  );
}
