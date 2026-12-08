import { isDateKey, romeDateKey } from "@/domain/rome-time";
import { z } from "zod";
import type { Db } from "@/db/client";
import { setting, user } from "@/db/schema";
import { DEFAULT_SETTINGS, type DeepPartial, type Settings } from "@/domain/defaults";
import {
  BODY_MAX,
  companyFields,
  CONDITION_KEYS,
  CONDITIONS_MAX,
  daysField,
  healthSettingsSchema,
  MESSAGE_KEYS,
  monitoringSettingsSchema,
  paymentSettingsSchema,
  renewalSettingsSchema,
  SUBJECT_MAX,
  templateText,
  WHATSAPP_MAX,
} from "@/domain/settings-validation";
import { STATUSES } from "@/domain/status";
import { UserError } from "@/server/errors";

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
    conditions: z.object({ web: conditionsText, mkt: conditionsText }).partial().strict(),
    templates: z
      .object(Object.fromEntries(STATUSES.map((s) => [s.key, templateSchema.optional()])))
      .strict(),
    quoteTemplate: z.object({ subject, body }).partial().strict(),
    staleDays: daysField("staleDays"),
    // overdueFrom is not part of the form: only the server writes it (saveRenewalsForm)
    renewals: renewalSettingsSchema.partial().extend({ overdueFrom: z.string().refine(isDateKey, "Data non valida").nullable().optional() }),
    payments: paymentSettingsSchema.partial(),
    monitoring: monitoringSettingsSchema.partial(),
    health: healthSettingsSchema.partial(),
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
const CONDITION_LINES = new Set(["web", "mkt"]);

/**
 * Drops what a stored value carries from the repair-shop model (conditions "rd"/"re", templates of
 * statuses that no longer exist): a settings row written before the agency model still loads.
 */
function dropLegacy(key: string, value: unknown): unknown {
  if (!isObj(value)) return value;
  const keep = key === "templates" ? STATUS_KEYS : key === "conditions" ? CONDITION_LINES : null;
  return keep ? Object.fromEntries(Object.entries(value).filter(([k]) => keep.has(k))) : value;
}

/**
 * Stored overrides of the `Settings` keys only (other rows of `setting` never reach `getSettings`,
 * and legacy keys such as `custodyDays` are ignored).
 */
function readStored(db: Db): Json {
  const out: Json = {};
  for (const row of db.select().from(setting).all()) {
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
export function updateSettings(db: Db, patch: DeepPartial<Settings>): Settings {
  const parsed = patchSchema.parse(patch);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const ids = [...(parsed.monitoring?.alertUserIds ?? []), ...(parsed.health?.alertUserIds ?? [])];
    if (ids.length) {
      const knownIds = new Set(t.select({ id: user.id }).from(user).all().map(({ id }) => id));
      if (ids.some((id) => !knownIds.has(id))) {
        throw new UserError("Uno dei destinatari degli avvisi non esiste");
      }
    }
    const stored = readStored(t);
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      const next = deepMerge(stored[key], value, key);
      t.insert(setting)
        .values({ key, value: next })
        .onConflictDoUpdate({ target: setting.key, set: { value: next } })
        .run();
    }
  });
  return getSettings(db);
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
