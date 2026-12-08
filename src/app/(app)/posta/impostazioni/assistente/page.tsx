import { CircleAlert, CircleCheck } from "lucide-react";
import Link from "next/link";
import { AiSettingsForm } from "@/components/mail/settings/ai-settings-form";
import { ModelTest } from "@/components/mail/settings/model-test";
import { RuleSuggestions } from "@/components/mail/settings/rule-suggestions";
import { BudgetBar, UsageCard } from "@/components/mail/settings/usage-report";
import { SettingsCard } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { listModels } from "@/server/ai/models";
import { isAiConfigured } from "@/server/ai/openrouter";
import { ruleSuggestions } from "@/server/ai/triage";
import { budgetState, romeMonth, usageReport } from "@/server/ai/usage";
import { listAccounts } from "@/server/mail/accounts";
import { getSettings } from "@/server/settings";

const monthName = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "Europe/Rome" });

export default async function AssistentePage({ searchParams }: { searchParams: Promise<{ mese?: string | string[] }> }) {
  const admin = await requireAdmin();
  const previous = (await searchParams).mese === "precedente";
  const db = getDb();
  const now = new Date();
  const settings = getSettings(db);
  const configured = isAiConfigured();
  const models = await listModels().catch(() => []);
  const accounts = listAccounts(db, admin);
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  // one millisecond before this month starts = last month
  const month = romeMonth(previous ? new Date(romeMonth(now).from.getTime() - 1) : now);
  const label = monthName.format(month.from);

  return (
    <div className="space-y-6">
      <SettingsCard id="chiave" title="Assistente AI">
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-sm font-medium">
            {configured ? (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            ) : (
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            )}
            {configured ? "Chiave OpenRouter configurata sul server" : "Manca OPENROUTER_API_KEY nel file .env"}
          </p>
          <BudgetBar budget={budgetState(db, settings, now)} />
        </div>
      </SettingsCard>
      <AiSettingsForm initial={settings.ai} models={models} />
      <ModelTest
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
        models={models}
        defaults={{ draftModel: settings.ai.defaultDraftModel, triageModel: settings.ai.defaultTriageModel }}
      />
      <RuleSuggestions
        suggestions={ruleSuggestions(db, admin).map((s) => ({
          fromAddress: s.fromAddress,
          accountId: s.accountId,
          accountName: names.get(s.accountId) ?? "casella eliminata",
          category: s.category,
          count: s.count,
        }))}
      />
      <UsageCard
        report={usageReport(db, month)}
        monthLabel={label.charAt(0).toUpperCase() + label.slice(1)}
        action={
          <Button asChild variant="outline" className="h-11 md:h-8">
            <Link href={previous ? "/posta/impostazioni/assistente#costi" : "/posta/impostazioni/assistente?mese=precedente#costi"} scroll={false}>
              {previous ? "Mese in corso" : "Mese precedente"}
            </Link>
          </Button>
        }
      />
    </div>
  );
}
