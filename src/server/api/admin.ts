/**
 * What the admin page `/impostazioni/api` reads and the glue its actions need: key list with usage,
 * audit query and CSV, mailbox access of a service account, admin notifications.
 * Writes on keys and accounts stay in `keys.ts` and `service-accounts.ts`.
 */
import { and, desc, eq, gte, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { apiAudit, apiKey, mailAccount, mailAccountAccess, user } from "@/db/schema";
import { addDaysKey, isDateKey, romeToUtc } from "@/domain/rome-time";
import type { NotifyPayload } from "@/server/deps";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/api-settings";
import { tFor } from "@/i18n/translate";
import { userError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";
import { getAccountAccess, setAccountAccess } from "@/server/mail/accounts";
import { quotaDay, quotaUsage } from "./quota";
import type { ApiKeyInfo } from "./keys";
import { PRESETS } from "./scopes";

const DAY_MS = 86_400_000;

export type KeyStatus = "active" | "expired" | "revoked";

export type KeyRow = ApiKeyInfo & {
  accountName: string;
  createdByName: string;
  revokedByName: string | null;
  status: KeyStatus;
  /** "Sola lettura", "Operativo" or "Personalizzato". */
  preset: string;
  /** Requests and errors (status >= 400) in the last 24 hours. */
  calls24h: number;
  errors24h: number;
  /** Today's use per bucket (Europe/Rome day), next to `quotas` (the limits). */
  usage: ReturnType<typeof quotaUsage>;
};

export function presetLabel(scopes: readonly string[]): string {
  const same = (a: readonly string[]) => a.length === scopes.length && a.every((s) => scopes.includes(s));
  if (same(PRESETS.readOnly.scopes)) return PRESETS.readOnly.label;
  if (same(PRESETS.operational.scopes)) return PRESETS.operational.label;
  return messages.it.preset.custom; // the badge translates from the scopes, not from this
}

export function keyStatus(k: Pick<ApiKeyInfo, "revokedAt" | "expiresAt">, now: Date): KeyStatus {
  if (k.revokedAt) return "revoked";
  return k.expiresAt.getTime() <= now.getTime() ? "expired" : "active";
}

/** Every key, newest first, with account and admin names and the numbers shown in the list. */
export function listApiKeys(db: Db, now: Date): KeyRow[] {
  const names = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((u) => [u.id, u.name]));
  const since = new Date(now.getTime() - DAY_MS);
  const calls = new Map(
    db
      .select({
        id: apiAudit.apiKeyId,
        calls: sql<number>`count(*)`,
        errors: sql<number>`coalesce(sum(case when ${apiAudit.status} >= 400 then 1 else 0 end), 0)`,
      })
      .from(apiAudit)
      .where(gte(apiAudit.at, since))
      .groupBy(apiAudit.apiKeyId)
      .all()
      .map((r) => [r.id, r]),
  );
  const day = quotaDay(now);
  return db
    .select()
    .from(apiKey)
    .orderBy(desc(apiKey.createdAt))
    .all()
    .map((row) => {
      const k: ApiKeyInfo & { secretHash?: string } = { ...row };
      delete k.secretHash;
      const c = calls.get(k.id);
      return {
        ...k,
        accountName: names.get(k.userId) ?? "—",
        createdByName: names.get(k.createdById) ?? "—",
        revokedByName: k.revokedById ? (names.get(k.revokedById) ?? "—") : null,
        status: keyStatus(k, now),
        preset: presetLabel(k.scopes),
        calls24h: Number(c?.calls ?? 0),
        errors24h: Number(c?.errors ?? 0),
        usage: quotaUsage(db, k.id, day),
      };
    });
}

/** Active admins (people): the recipients of every key notification. */
export function adminIds(db: Db): string[] {
  return db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "admin"), eq(user.isService, false), or(isNull(user.banned), eq(user.banned, false))))
    .all()
    .map((a) => a.id);
}

/** Tells every admin; never throws (a failed push must not undo a key change). */
export async function notifyAdmins(
  db: Db,
  notify: (p: NotifyPayload) => Promise<void>,
  p: { text: (locale: Locale) => { title: string; body: string }; tag: string },
): Promise<void> {
  try {
    await notify({ userIds: adminIds(db), text: p.text, url: "/impostazioni/api", tag: p.tag });
  } catch (e) {
    console.error("[api] admin notification not sent", e instanceof Error ? e.message : e);
  }
}

// ── mailbox access of the service accounts ─────────────────────────────────────────────────

export type MailboxAccess = { accountId: string; accountName: string; email: string };

/** Every mailbox and which service accounts may use it. */
export function listMailboxes(db: Db): MailboxAccess[] {
  return db
    .select({ accountId: mailAccount.id, accountName: mailAccount.name, email: mailAccount.email })
    .from(mailAccount)
    .orderBy(mailAccount.sortOrder, mailAccount.name)
    .all();
}

/** `serviceUserId` → ids of the mailboxes it may use. */
export function serviceMailAccess(db: Db): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const rows = db
    .select({ userId: mailAccountAccess.userId, accountId: mailAccountAccess.accountId })
    .from(mailAccountAccess)
    .innerJoin(user, eq(user.id, mailAccountAccess.userId))
    .where(eq(user.isService, true))
    .all();
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), r.accountId]);
  return out;
}

/**
 * Grants or removes one mailbox for a service account through the existing ACL (`mail_account_access`):
 * the other rows of the mailbox are rewritten unchanged, the service account never gets notifications.
 */
export function setServiceMailAccess(db: Db, admin: MailUser, serviceUserId: string, mailAccountId: string, allowed: boolean): void {
  assertMailAdmin(admin);
  const svc = db.select({ id: user.id }).from(user).where(and(eq(user.id, serviceUserId), eq(user.isService, true))).get();
  if (!svc) throw userError(messages, "error.accountNotFound");
  const rows = getAccountAccess(db, admin, mailAccountId).filter((r) => r.userId !== serviceUserId);
  if (allowed) rows.push({ userId: serviceUserId, notify: false });
  setAccountAccess(
    db,
    admin,
    mailAccountId,
    rows.map((r) => r.userId),
    Object.fromEntries(rows.map((r) => [r.userId, r.notify])),
  );
}

// ── audit log ──────────────────────────────────────────────────────────────────────────────

export const AUDIT_STATUS_FILTERS = ["ok", "401", "403", "404", "422", "429", "5xx"] as const;
export type AuditStatusFilter = (typeof AUDIT_STATUS_FILTERS)[number];

export type AuditFilters = {
  /** `api_key.id` */
  keyId?: string;
  status?: AuditStatusFilter;
  /** Substring of the operation id ("customers.get"). */
  operation?: string;
  /** Rome day keys, both included. */
  from?: string;
  to?: string;
};

export type AuditEntry = {
  id: string;
  at: Date;
  keyId: string;
  keyName: string;
  method: string;
  operationId: string | null;
  resourceType: string | null;
  resourceId: string | null;
  status: number;
  errorCode: string | null;
  ip: string | null;
  userAgent: string | null;
  durationMs: number;
};

function auditWhere(f: AuditFilters): SQL | undefined {
  const c: SQL[] = [];
  if (f.keyId) c.push(eq(apiAudit.apiKeyId, f.keyId));
  if (f.status === "ok") c.push(lt(apiAudit.status, 400));
  else if (f.status === "5xx") c.push(gte(apiAudit.status, 500));
  else if (f.status && (AUDIT_STATUS_FILTERS as readonly string[]).includes(f.status)) c.push(eq(apiAudit.status, Number(f.status)));
  if (f.operation) {
    const pattern = `%${f.operation.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    c.push(sql`${apiAudit.operationId} like ${pattern} escape '\\'`);
  }
  if (f.from && isDateKey(f.from)) c.push(gte(apiAudit.at, romeToUtc(f.from)));
  if (f.to && isDateKey(f.to)) c.push(lte(apiAudit.at, new Date(romeToUtc(addDaysKey(f.to, 1)).getTime() - 1)));
  return c.length ? and(...c) : undefined;
}

export function queryAudit(db: Db, f: AuditFilters, opts: { limit: number; offset?: number }): AuditEntry[] {
  return db
    .select({
      id: apiAudit.id,
      at: apiAudit.at,
      keyId: apiAudit.apiKeyId,
      keyName: sql<string | null>`(select ${apiKey.name} from ${apiKey} where ${apiKey.id} = ${apiAudit.apiKeyId})`,
      method: apiAudit.method,
      operationId: apiAudit.operationId,
      resourceType: apiAudit.resourceType,
      resourceId: apiAudit.resourceId,
      status: apiAudit.status,
      errorCode: apiAudit.errorCode,
      ip: apiAudit.ip,
      userAgent: apiAudit.userAgent,
      durationMs: apiAudit.durationMs,
    })
    .from(apiAudit)
    .where(auditWhere(f))
    .orderBy(desc(apiAudit.at), desc(apiAudit.id))
    .limit(opts.limit)
    .offset(opts.offset ?? 0)
    .all()
    .map((r) => ({ ...r, keyName: r.keyName ?? "—" }));
}

/** A cell that a spreadsheet would read as a formula starts with `= + - @` (or tab / CR): prefix it with an apostrophe. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_MAX_ROWS = 50_000;

export function auditCsv(db: Db, f: AuditFilters, locale: Locale = "it"): string {
  const t = tFor(messages, locale);
  const head = (["date", "key", "method", "operation", "resource", "resourceId", "status", "error", "ip", "userAgent", "duration"] as const).map((c) => t(`csv.${c}`));
  const lines = [head.map(csvCell).join(",")];
  for (const r of queryAudit(db, f, { limit: CSV_MAX_ROWS })) {
    lines.push(
      [
        r.at.toISOString(),
        r.keyName,
        r.method,
        r.operationId,
        r.resourceType,
        r.resourceId,
        r.status,
        r.errorCode,
        r.ip,
        r.userAgent,
        r.durationMs,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}
