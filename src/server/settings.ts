import { eq, inArray } from "drizzle-orm";
import { isDateKey, romeDateKey } from "@/domain/rome-time";
import { z } from "zod";
import type { Db } from "@/db/client";
import { mailAccount, setting, user } from "@/db/schema";
import { mergeLegacyConditions } from "@/domain/default-conditions";
import { DEFAULT_SETTINGS, type DeepPartial, type Settings } from "@/domain/defaults";
import {
  aiSettingsSchema,
  apiSettingsSchema,
  BODY_MAX,
  companyFields,
  CONDITION_KEYS,
  CONDITIONS_MAX,
  daysField,
  healthSettingsSchema,
  mailSettingsSchema,
  quickLinksSchema,
  quoteSettingsSchema,
  MESSAGE_KEYS,
  monitoringSettingsSchema,
  paymentSettingsSchema,
  renewalSettingsSchema,
  SUBJECT_MAX,
  templateText,
  ticketSettingsSchema,
  WHATSAPP_MAX,
} from "@/domain/settings-validation";
import { STATUSES } from "@/domain/status";
import { userError } from "@/server/errors";
import msg from "@/i18n/messages/server-core";
import { vmsg } from "@/i18n/zod";

export type { Settings, DeepPartial };

const subject = templateText(MESSAGE_KEYS, SUBJECT_MAX);
const body = templateText(MESSAGE_KEYS, BODY_MAX);
const conditionsText = templateText(CONDITION_KEYS, CONDITIONS_MAX);

const templateSchema = z
  .object({ emailEnabled: z.boolean(), subject, body, whatsapp: templateText(MESSAGE_KEYS, WHATSAPP_MAX) })
  .partial()
  .strict();

const patchSchema = z
  .object({
    company: z.object(companyFields).partial().strict(),
    conditions: z.object({ text: conditionsText }).partial().strict(),
    templates: z
      .object(Object.fromEntries(STATUSES.map((s) => [s.key, templateSchema.optional()])))
      .strict(),
    quoteTemplate: z.object({ subject, body }).partial().strict(),
    staleDays: daysField("staleDays"),
    // overdueFrom is not part of the form: only the server writes it (saveRenewalsForm)
    renewals: renewalSettingsSchema.partial().extend({ overdueFrom: z.string().refine(isDateKey, vmsg(msg, "validation.dateInvalid")).nullable().optional() }),
    payments: paymentSettingsSchema.partial(),
    monitoring: monitoringSettingsSchema.partial(),
    health: healthSettingsSchema.partial(),
    ai: aiSettingsSchema.partial(),
    mail: mailSettingsSchema.partial(),
    links: quickLinksSchema,
    quote: quoteSettingsSchema.partial(),
    tickets: ticketSettingsSchema.partial(),
    api: apiSettingsSchema.partial(),
  })
  .partial()
  .strict();

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge(base: unknown, over: unknown, path = ""): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v, path ? `${path}.${k}` : k);
  return out;
}

const STATUS_KEYS = new Set<string>(STATUSES.map((st) => st.key));

/**
 * Drops what a stored value carries from the repair-shop model (templates of statuses that no longer
 * exist) and converts the conditions stored per work line (`{ web, mkt }`) into the single text:
 * a settings row written before the agency model or before the unified projects still loads.
 */
function dropLegacy(key: string, value: unknown): unknown {
  if (!isObj(value)) return value;
  if (key === "conditions") {
    if (typeof value.text === "string") return { text: value.text };
    const merged = mergeLegacyConditions(value.web, value.mkt);
    return merged === null ? {} : { text: merged };
  }
  return key === "templates" ? Object.fromEntries(Object.entries(value).filter(([k]) => STATUS_KEYS.has(k))) : value;
}

/**
 * Stored overrides of the `Settings` keys only (other rows of `setting` never reach `getSettings`,
 * and legacy keys such as `custodyDays` are ignored).
 */
function readStored(db: Db): Json {
  const out: Json = {};
  for (const row of db.select().from(setting).where(inArray(setting.key, Object.keys(DEFAULT_SETTINGS))).all()) {
    if (Object.hasOwn(DEFAULT_SETTINGS, row.key)) out[row.key] = dropLegacy(row.key, row.value);
  }
  return out;
}

/** Defaults deep-merged with the stored overrides. */
export function getSettings(db: Db): Settings {
  return deepMerge(DEFAULT_SETTINGS, readStored(db)) as Settings;
}

/**
 * Validates the patch (Italian messages: company fields, known placeholders only, day bounds),
 * merges it into the stored values in one transaction and returns the full settings.
 */
export function updateSettings(db: Db, patch: DeepPartial<Settings>, now: Date = new Date()): Settings {
  const parsed = patchSchema.parse(patch);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const ids = [...(parsed.monitoring?.alertUserIds ?? []), ...(parsed.health?.alertUserIds ?? [])];
    if (ids.length) {
      const knownIds = new Set(t.select({ id: user.id }).from(user).all().map(({ id }) => id));
      if (ids.some((id) => !knownIds.has(id))) {
        throw userError(msg, "settings.alertUserMissing");
      }
    }
    const tickets = parsed.tickets ? prepareTicketsPatch(t, parsed.tickets, now) : undefined;
    const stored = readStored(t);
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      const next = deepMerge(stored[key], key === "tickets" ? tickets : value, key);
      if (key === "tickets" && tickets?.assignment) (next as Json).assignment = tickets.assignment;
      t.insert(setting)
        .values({ key, value: next })
        .onConflictDoUpdate({ target: setting.key, set: { value: next } })
        .run();
    }
  });
  return getSettings(db);
}

/**
 * The `tickets` patch as it is stored: the client's `intakeSince` is dropped, the support mailbox and
 * the users of `assignment` must exist, and `intakeSince` becomes `now` when the email intake is
 * turned on or the mailbox changes (so no old mail is ever imported); `assignment` is replaced, not merged.
 */
function prepareTicketsPatch(t: Db, patch: NonNullable<z.infer<typeof patchSchema>["tickets"]>, now: Date): Json {
  const { intakeSince: _ignored, ...rest } = patch;
  const current = getSettings(t).tickets;
  const out: Json = { ...rest };
  if (rest.accountId) {
    if (!t.select({ id: mailAccount.id }).from(mailAccount).where(eq(mailAccount.id, rest.accountId)).get()) {
      throw userError(msg, "settings.accountMissing");
    }
  }
  const users = Object.values(rest.assignment ?? {});
  if (users.length) {
    const known = new Set(t.select({ id: user.id }).from(user).all().map(({ id }) => id));
    if (users.some((u) => !known.has(u))) throw userError(msg, "settings.assigneeMissing");
  }
  const accountId = rest.accountId === undefined ? current.accountId : rest.accountId;
  const emailIntake = rest.emailIntake ?? current.emailIntake;
  const turnedOn = rest.emailIntake === true && !current.emailIntake;
  if (turnedOn || (rest.accountId !== undefined && rest.accountId !== current.accountId)) {
    out.intakeSince = accountId && emailIntake ? now.toISOString() : null;
  }
  return out;
}

/**
 * Save of the «Rinnovi e avvisi» form. Switching the solleciti from off to on records today (Rome)
 * as `overdueFrom`; switching them off keeps it. The client cannot set the date.
 */
export function saveRenewalsForm(
  db: Db,
  form: DeepPartial<Pick<Settings, "renewals" | "payments" | "monitoring">>,
  now: Date,
): Settings {
  const renewals = { ...form.renewals };
  delete renewals.overdueFrom;
  const turnedOn = renewals.overdueEnabled === true && !getSettings(db).renewals.overdueEnabled;
  return updateSettings(db, { ...form, renewals: { ...renewals, ...(turnedOn ? { overdueFrom: romeDateKey(now) } : {}) } });
}
