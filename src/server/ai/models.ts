/**
 * The OpenRouter model catalogue (DESIGN «Impostazioni AI»): cached 24 h in memory, with the last
 * copy in the `setting` table (key `openrouter_models`) for when OpenRouter does not answer.
 */
import { eq } from "drizzle-orm";
import { getDb, type Db } from "@/db/client";
import { setting } from "@/db/schema";
import { UserError } from "@/server/errors";
import { OPENROUTER_BASE_URL } from "./openrouter";

export const MODELS_SETTING_KEY = "openrouter_models";
const TTL_MS = 24 * 60 * 60_000;
/** After a failed download, how long the old copy is used before trying again. */
const RETRY_MS = 10 * 60_000;

export type ModelInfo = {
  id: string;
  name: string;
  contextLength: number;
  promptUsdPerM: number;
  completionUsdPerM: number;
  /** `~vendor/model-latest`: follows the newest model of a family. */
  isAlias: boolean;
  recommended: boolean;
};

type CatalogEntry = Omit<ModelInfo, "isAlias" | "recommended"> & { structured: boolean; tools: boolean };

export type ModelsOptions = { db?: Db; fetch?: typeof fetch; now?: Date; env?: Record<string, string | undefined> };

const cache = globalThis as { __crmAiModels?: { entries: CatalogEntry[]; until: number } };

export function resetModelsCache(): void {
  delete cache.__crmAiModels;
}

const FAKE_CATALOG: CatalogEntry[] = [
  ["google/gemini-4-hydrogen", "Google: Gemini 4 Hydrogen (prova)", 1_000_000, 2, 12],
  ["google/gemini-3.8-flash", "Google: Gemini 3.8 Flash (prova)", 1_000_000, 0.5, 3],
  ["google/gemini-3.5-flash-lite", "Google: Gemini 3.5 Flash Lite (prova)", 1_000_000, 0.1, 0.4],
  ["example/modello-di-prova", "Modello di prova", 128_000, 1, 2],
  ["~google/gemini-flash-latest", "Google: Gemini Flash (ultima versione, prova)", 1_000_000, 0.5, 3],
].map(([id, name, contextLength, promptUsdPerM, completionUsdPerM]) => ({
  id: id as string,
  name: name as string,
  contextLength: contextLength as number,
  promptUsdPerM: promptUsdPerM as number,
  completionUsdPerM: completionUsdPerM as number,
  structured: true,
  tools: true,
}));

type RawModel = {
  id?: unknown;
  name?: unknown;
  context_length?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown };
  supported_parameters?: unknown;
};

/** USD per token (string) → USD per million tokens; unknown or negative ("variable") = 0. */
const perMillion = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1e10) / 1e4 : 0;
};

function parseCatalog(json: unknown): CatalogEntry[] {
  const data = (json as { data?: RawModel[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((m) => {
    if (typeof m?.id !== "string") return [];
    const supported = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    // only models that can answer with our JSON schemas are ever offered
    if (!supported.includes("structured_outputs")) return [];
    return [
      {
        id: m.id,
        name: typeof m.name === "string" ? m.name : m.id,
        contextLength: Number(m.context_length) || 0,
        promptUsdPerM: perMillion(m.pricing?.prompt),
        completionUsdPerM: perMillion(m.pricing?.completion),
        structured: true,
        tools: supported.includes("tools"),
      },
    ];
  });
}

/** Lower comes first; null = not one of the recommended families. */
function recommendedRank(id: string): number | null {
  if (id.startsWith("google/gemini-4-")) return 0;
  if (id === "google/gemini-3.8-flash") return 1;
  if (id === "google/gemini-3.5-flash-lite") return 2;
  return null;
}

async function catalog(options: ModelsOptions): Promise<CatalogEntry[] | null> {
  const env = options.env ?? process.env;
  if (env.OPENROUTER_TRANSPORT === "fake") return FAKE_CATALOG;
  const now = (options.now ?? new Date()).getTime();
  const cached = cache.__crmAiModels;
  if (cached && cached.until > now) return cached.entries;
  const db = options.db ?? getDb();
  try {
    const res = await (options.fetch ?? fetch)(`${OPENROUTER_BASE_URL}/models`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const entries = parseCatalog(await res.json());
    if (!entries.length) throw new Error("empty catalogue");
    cache.__crmAiModels = { entries, until: now + TTL_MS };
    const value = { fetchedAt: now, models: entries };
    db.insert(setting)
      .values({ key: MODELS_SETTING_KEY, value })
      .onConflictDoUpdate({ target: setting.key, set: { value } })
      .run();
    return entries;
  } catch (e) {
    console.warn(`[openrouter] elenco modelli non scaricato: ${e instanceof Error ? e.message : "errore"}`);
    const saved = db.select().from(setting).where(eq(setting.key, MODELS_SETTING_KEY)).get()?.value as
      | { models?: CatalogEntry[] }
      | undefined;
    const entries = cached?.entries ?? (saved?.models?.length ? saved.models : null);
    if (entries) cache.__crmAiModels = { entries, until: now + RETRY_MS };
    return entries;
  }
}

/** Models that can be chosen: recommended first, aliases last. `needTools`: for mailboxes with on-demand skills. */
export async function listModels(options: ModelsOptions & { needTools?: boolean } = {}): Promise<ModelInfo[]> {
  const entries = await catalog(options);
  if (!entries) throw new UserError("Impossibile leggere l'elenco dei modelli di OpenRouter: riprova tra poco");
  const group = (m: ModelInfo) => (m.isAlias ? 3 : m.recommended ? 0 : 1);
  return entries
    .filter((m) => !options.needTools || m.tools)
    .map(({ id, name, contextLength, promptUsdPerM, completionUsdPerM }) => ({
      id,
      name,
      contextLength,
      promptUsdPerM,
      completionUsdPerM,
      isAlias: id.startsWith("~"),
      recommended: recommendedRank(id) !== null,
    }))
    .sort(
      (a, b) =>
        group(a) - group(b) || (recommendedRank(a.id) ?? 9) - (recommendedRank(b.id) ?? 9) || a.id.localeCompare(b.id),
    );
}

/**
 * Call before saving a chosen model. Passes when the catalogue cannot be read at all (never
 * downloaded and OpenRouter unreachable): saving the settings must not depend on the network.
 */
export async function assertModelAvailable(id: string, options: ModelsOptions & { needTools?: boolean } = {}): Promise<void> {
  const entries = await catalog(options);
  if (!entries) return;
  const found = entries.find((m) => m.id === id);
  if (!found) throw new UserError(`Il modello ${id} non è disponibile: scegline un altro`);
  if (options.needTools && !found.tools) {
    throw new UserError(`Il modello ${id} non può caricare le skill «Quando serve»: scegline un altro`);
  }
}
