import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertModelAvailable, listModels, resetModelsCache } from "@/server/ai/models";
import { createTestDb } from "../helpers/db";

const model = (id: string, supported = ["structured_outputs", "tools"]) => ({
  id,
  name: id,
  context_length: 128000,
  pricing: { prompt: "0.000002", completion: "0.000012" },
  supported_parameters: supported,
});

const catalogue = [
  model("~google/gemini-flash-latest"),
  model("example/aaa"),
  model("google/gemini-4-hydrogen"),
  model("example/senza-strumenti", ["structured_outputs"]),
  model("example/senza-schema", ["tools"]),
];

describe("model catalogue", () => {
  beforeEach(() => {
    resetModelsCache();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("lists models with prices, recommended first and aliases last, cached for a day", async () => {
    const db = createTestDb();
    let calls = 0;
    const fetch = (async () => {
      calls++;
      return Response.json({ data: catalogue });
    }) as unknown as typeof globalThis.fetch;
    const at = (hours: number) => ({ db, fetch, env: {}, now: new Date(Date.UTC(2026, 11, 2, hours)) });
    const list = await listModels(at(0));
    expect(list.map((m) => m.id)).toEqual([
      "google/gemini-4-hydrogen",
      "example/aaa",
      "example/senza-strumenti",
      "~google/gemini-flash-latest",
    ]);
    expect(list[0]).toMatchObject({ promptUsdPerM: 2, completionUsdPerM: 12, recommended: true, isAlias: false });
    expect((await listModels({ ...at(1), needTools: true })).map((m) => m.id)).not.toContain("example/senza-strumenti");
    expect(calls).toBe(1);
    await listModels(at(25));
    expect(calls).toBe(2);
  });

  it("falls back to the saved copy when OpenRouter does not answer", async () => {
    const db = createTestDb();
    await listModels({ db, env: {}, fetch: (async () => Response.json({ data: catalogue })) as unknown as typeof fetch });
    resetModelsCache();
    const down = { db, env: {}, fetch: (async () => new Response("", { status: 500 })) as unknown as typeof fetch };
    expect((await listModels(down)).map((m) => m.id)).toContain("example/aaa");
    await expect(assertModelAvailable("example/aaa", down)).resolves.toBeUndefined();
    await expect(assertModelAvailable("example/sparito", down)).rejects.toThrow("non è disponibile");
    await expect(assertModelAvailable("example/senza-strumenti", { ...down, needTools: true })).rejects.toThrow("skill");
  });

  it("says so without any copy, without blocking the settings", async () => {
    const down = {
      db: createTestDb(),
      env: {},
      fetch: (async () => {
        throw new TypeError("offline");
      }) as unknown as typeof fetch,
    };
    await expect(listModels(down)).rejects.toThrow("elenco dei modelli");
    await expect(assertModelAvailable("example/qualsiasi", down)).resolves.toBeUndefined();
  });

  it("offers a fixed list with the test transport", async () => {
    const list = await listModels({ env: { OPENROUTER_TRANSPORT: "fake" } });
    expect(list[0].id).toBe("google/gemini-4-hydrogen");
  });
});
