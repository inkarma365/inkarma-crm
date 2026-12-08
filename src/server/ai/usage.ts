/** What the assistant spends: one `ai_run` row per answer of OpenRouter, and the monthly budget. */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { aiRun, mailAccount } from "@/db/schema";
import type { AiRunKind, AiRunStatus } from "@/domain/mail/types";
import { addMonthsKey, monthStartKey, romeDateKey, romeToUtc } from "@/domain/rome-time";
import type { Settings } from "@/domain/defaults";
import type { ChatUsage } from "./openrouter";

export type RunInput = {
  kind: AiRunKind;
  accountId?: string | null;
  messageId?: string | null;
  draftId?: string | null;
  /** null = the assistant on its own (triage, automatic drafts). */
  userId?: string | null;
  model: string;
  status: AiRunStatus;
  usage?: ChatUsage;
  durationMs: number;
  /** Italian sentence, never the provider's text. */
  error?: string | null;
  now: Date;
};

export function recordRun(db: Db, run: RunInput): string {
  const id = randomUUID();
  db.insert(aiRun)
    .values({
      id,
      kind: run.kind,
      accountId: run.accountId ?? null,
      messageId: run.messageId ?? null,
      draftId: run.draftId ?? null,
      userId: run.userId ?? null,
      model: run.model,
      status: run.status,
      promptTokens: run.usage?.promptTokens ?? 0,
      completionTokens: run.usage?.completionTokens ?? 0,
      cachedTokens: run.usage?.cachedTokens ?? 0,
      costUsd: run.usage?.costUsd ?? 0,
      durationMs: Math.max(0, Math.round(run.durationMs)),
      error: run.error ?? null,
      createdAt: run.now,
    })
    .run();
  return id;
}

const cost = sql<number>`coalesce(sum(${aiRun.costUsd}), 0)`.mapWith(Number);
const runs = sql<number>`count(*)`.mapWith(Number);
const tokens = sql<number>`coalesce(sum(${aiRun.promptTokens} + ${aiRun.completionTokens}), 0)`.mapWith(Number);
const totals = { costUsd: cost, runs, tokens };

/** The Rome calendar month of `now`, as instants. */
export function romeMonth(now: Date): { from: Date; to: Date } {
  const start = monthStartKey(romeDateKey(now));
  return { from: romeToUtc(start), to: romeToUtc(addMonthsKey(start, 1)) };
}

export function monthSpendUsd(db: Db, now: Date): number {
  const { from, to } = romeMonth(now);
  return (
    db
      .select({ costUsd: cost })
      .from(aiRun)
      .where(and(gte(aiRun.createdAt, from), lt(aiRun.createdAt, to)))
      .get()?.costUsd ?? 0
  );
}

export type BudgetState = { spent: number; budget: number; exceeded: boolean };

/** `exceeded` once the month's spend reaches the budget (a budget of 0 stops everything automatic). */
export function budgetState(db: Db, settings: Settings, now: Date): BudgetState {
  const spent = monthSpendUsd(db, now);
  const budget = settings.ai.monthlyBudgetUsd;
  return { spent, budget, exceeded: spent >= budget };
}

export type UsageTotals = { costUsd: number; runs: number; tokens: number };
export type UsageReport = {
  total: UsageTotals;
  /** `accountId` null = no mailbox; `name` null also for a deleted one. */
  byAccount: (UsageTotals & { accountId: string | null; name: string | null })[];
  byKind: (UsageTotals & { kind: AiRunKind })[];
  byModel: (UsageTotals & { model: string })[];
  /** The latest 50 calls in the period, newest first. */
  lastRuns: (typeof aiRun.$inferSelect & { accountName: string | null })[];
};

/** For the AI settings page. `from` included, `to` excluded. Callers check that the user is an administrator. */
export function usageReport(db: Db, { from, to }: { from: Date; to: Date }): UsageReport {
  const period = and(gte(aiRun.createdAt, from), lt(aiRun.createdAt, to));
  const total = db.select(totals).from(aiRun).where(period).get() ?? { costUsd: 0, runs: 0, tokens: 0 };
  const byAccount = db
    .select({ accountId: aiRun.accountId, name: mailAccount.name, ...totals })
    .from(aiRun)
    .leftJoin(mailAccount, eq(mailAccount.id, aiRun.accountId))
    .where(period)
    .groupBy(aiRun.accountId)
    .orderBy(desc(cost))
    .all();
  const byKind = db.select({ kind: aiRun.kind, ...totals }).from(aiRun).where(period).groupBy(aiRun.kind).orderBy(desc(cost)).all();
  const byModel = db.select({ model: aiRun.model, ...totals }).from(aiRun).where(period).groupBy(aiRun.model).orderBy(desc(cost)).all();
  const lastRuns = db
    .select({ run: aiRun, accountName: mailAccount.name })
    .from(aiRun)
    .leftJoin(mailAccount, eq(mailAccount.id, aiRun.accountId))
    .where(period)
    .orderBy(desc(aiRun.createdAt))
    .limit(50)
    .all()
    .map((r) => ({ ...r.run, accountName: r.accountName }));
  return { total, byAccount, byKind, byModel, lastRuns };
}
