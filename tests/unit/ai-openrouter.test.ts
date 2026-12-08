import { describe, expect, it } from "vitest";
import { createOpenRouterClient, getLlm, isAiConfigured, LlmError, type ChatDelta, type ChatRequest } from "@/server/ai/openrouter";

const request: ChatRequest = {
  model: "example/modello",
  messages: [{ role: "user", content: "testo riservato dell'email" }],
  response_format: { type: "json_schema", json_schema: { name: "triage", strict: true, schema: { type: "object" } } },
};

const completion = {
  model: "example/modello-001",
  choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }],
  usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0021, prompt_tokens_details: { cached_tokens: 100 } },
};

function client(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const waits: number[] = [];
  const logs: string[] = [];
  const llm = createOpenRouterClient({
    apiKey: "chiave-di-prova",
    referer: "https://crm.example.com",
    sleep: async (ms) => void waits.push(ms),
    log: (line) => logs.push(line),
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses.shift();
      if (!next || next instanceof Error) throw next ?? new Error("no more answers");
      return next;
    }) as typeof fetch,
  });
  return { llm, calls, waits, logs };
}

const sse = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );

async function collect(stream: AsyncIterable<ChatDelta>) {
  const out: ChatDelta[] = [];
  for await (const d of stream) out.push(d);
  return out;
}

describe("OpenRouter client", () => {
  it("sends the schema, refuses data collection and reads usage and cost", async () => {
    const { llm, calls, logs } = client([Response.json(completion)]);
    const res = await llm.chat({ ...request, provider: { data_collection: "allow" }, timeoutMs: 5000 });
    expect(res).toMatchObject({
      model: "example/modello-001",
      content: '{"ok":true}',
      finishReason: "stop",
      usage: { promptTokens: 120, completionTokens: 30, cachedTokens: 100, costUsd: 0.0021 },
    });
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer chiave-di-prova");
    expect(headers["HTTP-Referer"]).toBe("https://crm.example.com");
    expect(headers["X-Title"]).toBe("inKarma CRM");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.provider).toEqual({ data_collection: "deny" });
    expect(body.usage).toEqual({ include: true });
    expect(body.response_format.json_schema.name).toBe("triage");
    expect(body).not.toHaveProperty("timeoutMs");
    expect(logs.join("\n")).toMatch(/model=example\/modello status=200 ms=\d+/);
    expect(logs.join("\n")).not.toContain("riservato");
  });

  it("parses a stream with comments, split lines, tool calls and reasoning", async () => {
    const chunk = (delta: unknown, more: object = {}) =>
      `data: ${JSON.stringify({ model: "example/modello-001", choices: [{ delta, ...more }] })}\n\n`;
    const all = [
      ": OPENROUTER PROCESSING\n\n",
      chunk({ content: "Ciao " }),
      chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "pen" }] }),
      chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "so" }] }),
      chunk({ content: "però" }),
      chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "load_skill", arguments: '{"na' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'me":"x"}' } }] }, { finish_reason: "tool_calls" }),
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.5 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    // cut at arbitrary points, also inside a line
    const pieces = all.match(/[\s\S]{1,37}/g)!;
    const { llm, calls } = client([sse(pieces)]);
    const out = await collect(llm.chatStream(request));
    expect(out.filter((d) => d.type === "content").map((d) => d.type === "content" && d.text)).toEqual(["Ciao ", "però"]);
    const done = out.at(-1)!;
    expect(done.type === "done" && done.response).toMatchObject({
      content: "Ciao però",
      finishReason: "tool_calls",
      toolCalls: [{ id: "c1", type: "function", function: { name: "load_skill", arguments: '{"name":"x"}' } }],
      usage: { promptTokens: 5, completionTokens: 2, costUsd: 0.5 },
      reasoningDetails: [{ type: "reasoning.text", index: 0, text: "penso" }],
    });
    expect(JSON.parse(String(calls[0].init.body)).stream).toBe(true);
  });

  it("rejects a stream cut halfway and an error inside the stream", async () => {
    const cut = client([sse(['data: {"choices":[{"delta":{"content":"Ci"}}]}\n\n'])]);
    await expect(collect(cut.llm.chatStream(request))).rejects.toMatchObject({ kind: "rete" });
    const failed = client([sse(['data: {"error":{"code":402,"message":"no credits"}}\n\n'])]);
    await expect(collect(failed.llm.chatStream(request))).rejects.toThrow("Credito OpenRouter esaurito");
  });

  it("retries 429 and 5xx twice, honouring Retry-After", async () => {
    const ok = client([
      new Response("", { status: 429, headers: { "retry-after": "2" } }),
      new Response("", { status: 503 }),
      Response.json(completion),
    ]);
    await expect(ok.llm.chat(request)).resolves.toMatchObject({ content: '{"ok":true}' });
    expect(ok.waits).toEqual([2000, 3000]);

    const down = client([500, 502, 503].map((status) => new Response("", { status })));
    await expect(down.llm.chat(request)).rejects.toMatchObject({ kind: "server", status: 503 });
    expect(down.calls).toHaveLength(3);
  });

  it.each([
    [401, "chiave", "Chiave OpenRouter non valida"],
    [402, "credito", "Credito OpenRouter esaurito"],
    [404, "modello", "Il modello example/modello non è più disponibile: scegline un altro"],
    [400, "modello", "OpenRouter ha rifiutato la richiesta per il modello example/modello: prova con un altro modello"],
  ])("maps status %i to an Italian message without retrying", async (status, kind, message) => {
    const { llm, calls, waits } = client([new Response('{"error":{"message":"raw provider detail"}}', { status })]);
    const error = await llm.chat(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({ kind, message });
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("tells moderation and a missing private provider from a bad key or a removed model", async () => {
    const reply = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });
    const moderated = await client([reply(403, "Input was flagged by moderation")]).llm.chat(request).catch((e: unknown) => e);
    expect(moderated).toMatchObject({ kind: "risposta", message: expect.stringContaining("ha rifiutato questo contenuto") });
    const policy = await client([reply(404, "No endpoints found matching your data policy")]).llm.chat(request).catch((e: unknown) => e);
    expect(policy).toMatchObject({ kind: "modello", message: expect.stringContaining("non conservare i dati") });
    const key = await client([reply(403, "Forbidden")]).llm.chat(request).catch((e: unknown) => e);
    expect(key).toMatchObject({ kind: "chiave" });
  });

  it("tells a network failure from a cancelled request", async () => {
    await expect(client([new TypeError("fetch failed")]).llm.chat(request)).rejects.toMatchObject({ kind: "rete" });
    const abort = new AbortController();
    abort.abort();
    await expect(client([new Error("aborted")]).llm.chat({ ...request, signal: abort.signal })).rejects.toMatchObject({
      kind: "annullata",
    });
  });

  it("is off without a key and fake with the test transport", () => {
    expect(isAiConfigured({})).toBe(false);
    expect(getLlm({})).toBeNull();
    expect(getLlm({ OPENROUTER_TRANSPORT: "fake" })).not.toBeNull();
    expect(getLlm({ OPENROUTER_API_KEY: "k" })).not.toBeNull();
  });
});
