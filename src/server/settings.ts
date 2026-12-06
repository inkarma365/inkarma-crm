import { z } from "zod";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { DEFAULT_SETTINGS, type DeepPartial, type Settings } from "@/domain/defaults";
import {
  BODY_MAX,
  companyFields,
  CONDITION_KEYS,
  CONDITIONS_MAX,
  daysField,
  MESSAGE_KEYS,
  SUBJECT_MAX,
  templateText,
  WHATSAPP_MAX,
} from "@/domain/settings-validation";
import { STATUSES } from "@/domain/status";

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
    conditions: z.object({ rd: conditionsText, re: conditionsText }).partial().strict(),
    templates: z
      .object(Object.fromEntries(STATUSES.map((s) => [s.key, templateSchema.optional()])))
      .strict(),
    quoteTemplate: z.object({ subject, body }).partial().strict(),
    staleDays: daysField("staleDays"),
    custodyDays: daysField("custodyDays"),
    workCopyDays: daysField("workCopyDays"),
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

/**
 * Stored overrides of the `Settings` keys only. Other rows of `setting` never reach `getSettings`.
 */
function readStored(db: Db): Json {
  const out: Json = {};
  for (const row of db.select().from(setting).all()) {
    if (Object.hasOwn(DEFAULT_SETTINGS, row.key)) out[row.key] = row.value;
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
  const parsed = patchSchema.parse(patch) as Json;
  db.transaction((tx) => {
    const t = tx as unknown as Db;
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
