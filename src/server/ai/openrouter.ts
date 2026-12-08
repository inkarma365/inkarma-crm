/**
 * `LlmPort`: chat completions on OpenRouter (docs/posta/DESIGN.md «Porte», «Impostazioni AI»).
 * Request fields keep OpenRouter's names (snake_case) and are sent as they are, except `timeoutMs`
 * and `signal`. Prompts and answers are never logged: only model, status and duration.
 */
import { publicBaseUrl } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fakeLlm } from "./fake-llm";

export type CacheControl = { type: "ephemeral" };
export type TextPart = { type: "text"; text: string; cache_control?: CacheControl };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: "system" | "user"; content: string | TextPart[] }
  /** `reasoning_details` must go back with the tool calls of reasoning models (Gemini refuses otherwise). */
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_details?: unknown[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ChatTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatToolChoice = "auto" | "none" | "required" | { type: "function"; function: { name: string } };

export type ResponseFormat = {
  type: "json_schema";
  json_schema: { name: string; strict?: boolean; schema: Record<string, unknown> };
};

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  response_format?: ResponseFormat;
  tools?: ChatTool[];
  tool_choice?: ChatToolChoice;
  provider?: { data_collection?: "allow" | "deny"; require_parameters?: boolean };
  usage?: { include: boolean };
  temperature?: number;
  max_tokens?: number;
  /** Not sent to OpenRouter. For streams: the longest silence (the whole call: three times this). */
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type ChatUsage = { promptTokens: number; completionTokens: number; cachedTokens: number; costUsd: number };

export type ChatResponse = {
  /** The model that answered. */
  model: string;
  /** "" when the answer is only tool calls. */
  content: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  usage: ChatUsage;
  reasoningDetails?: unknown[];
};

/** `content` pieces as they arrive, then exactly one `done` with the whole response. */
export type ChatDelta = { type: "content"; text: string } | { type: "done"; response: ChatResponse };

export type LlmPort = {
  chat(request: ChatRequest): Promise<ChatResponse>;
  chatStream(request: ChatRequest): AsyncIterable<ChatDelta>;
};

export type LlmErrorKind = "chiave" | "credito" | "modello" | "limite" | "timeout" | "rete" | "server" | "lunghezza" | "annullata" | "risposta";

/** A failed call, with an Italian sentence that can be shown as it is. */
export class LlmError extends UserError {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export const ZERO_USAGE: ChatUsage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0 };

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_TIMEOUT_MS = 60_000;
const RETRIES = 2;
const MAX_RETRY_WAIT_MS = 20_000;

export type OpenRouterOptions = {
  apiKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
  /** `HTTP-Referer`: the CRM's public address. */
  referer?: string;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

function errorFor(status: number, model: string, providerMessage = ""): LlmError {
  // 403 is also the provider's moderation refusing this one input: that is about the email, not the key
  if (status === 403 && /moderat|flagged/i.test(providerMessage)) {
    return new LlmError("risposta", `Il modello ${model} ha rifiutato questo contenuto: scegline un altro o scrivi a mano`, status);
  }
  if (status === 401 || status === 403) return new LlmError("chiave", "Chiave OpenRouter non valida", status);
  if (status === 402) return new LlmError("credito", "Credito OpenRouter esaurito", status);
  if (status === 408 || status === 524) return new LlmError("timeout", "Il modello non ha risposto in tempo: riprova", status);
  if (status === 413 || (status === 400 && /context.{0,20}(length|window)|too (long|large)|maximum.{0,20}tokens/i.test(providerMessage))) {
    return new LlmError("lunghezza", `La richiesta è troppo lunga per il modello ${model}: scegli un modello con più contesto`, status);
  }
  if (status === 404 && /data.{0,10}polic|no endpoints/i.test(providerMessage)) {
    return new LlmError(
      "modello",
      `Nessun fornitore del modello ${model} accetta di non conservare i dati inviati: scegline un altro`,
      status,
    );
  }
  if (status === 404) return new LlmError("modello", `Il modello ${model} non è più disponibile: scegline un altro`, status);
  if (status === 400) {
    return new LlmError("modello", `OpenRouter ha rifiutato la richiesta per il modello ${model}: prova con un altro modello`, status);
  }
  if (status === 429) {
    return new LlmError("limite", "Troppe richieste a OpenRouter: riprova tra poco", status);
  }
  return new LlmError("server", "OpenRouter non risponde: riprova tra poco", status);
}

/** `Retry-After` in milliseconds (seconds or HTTP date), null when absent or unreadable. */
function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  if (/^\d+(\.\d+)?$/.test(header.trim())) return Number(header) * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

type RawUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
  prompt_tokens_details?: { cached_tokens?: number };
};

function toUsage(u: RawUsage | null | undefined): ChatUsage {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    promptTokens: Math.round(n(u?.prompt_tokens)),
    completionTokens: Math.round(n(u?.completion_tokens)),
    cachedTokens: Math.round(n(u?.prompt_tokens_details?.cached_tokens)),
    costUsd: n(u?.cost),
  };
}

type RawToolCall = { index?: number; id?: string; type?: string; function?: { name?: string; arguments?: string } };
type RawError = { code?: number | string; message?: string };
type RawChoice = {
  message?: { content?: string | null; tool_calls?: RawToolCall[]; reasoning_details?: unknown[] };
  delta?: { content?: string | null; tool_calls?: RawToolCall[]; reasoning_details?: unknown[] };
  finish_reason?: string | null;
  error?: RawError;
};
type RawResponse = { model?: string; choices?: RawChoice[]; usage?: RawUsage | null; error?: RawError };

/** An error reported inside a 200 answer (or inside the stream). */
function embeddedError(raw: RawResponse, model: string): LlmError | null {
  const err = raw.error ?? raw.choices?.[0]?.error;
  if (!err) return null;
  const code = Number(err.code);
  return errorFor(Number.isInteger(code) && code >= 400 ? code : 502, model, err.message);
}

/** Consecutive text pieces of the same reasoning block are joined; everything else is kept as it came. */
function pushReasoning(into: Record<string, unknown>[], items: unknown[] | undefined): void {
  for (const item of items ?? []) {
    if (!item || typeof item !== "object") continue;
    const next = item as Record<string, unknown>;
    const last = into.at(-1);
    const field = next.type === "reasoning.text" ? "text" : next.type === "reasoning.summary" ? "summary" : null;
    if (field && last && last.type === next.type && last.index === next.index) {
      into[into.length - 1] = { ...last, ...next, [field]: `${String(last[field] ?? "")}${String(next[field] ?? "")}` };
    } else {
      into.push({ ...next });
    }
  }
}

/** Aborts on the caller's signal, after `idleMs` without `touch()`, or after `totalMs`. */
function deadline(signal: AbortSignal | undefined, idleMs: number, totalMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const expire = () => {
    timedOut = true;
    controller.abort();
  };
  let idle = setTimeout(expire, idleMs);
  const total = setTimeout(expire, totalMs);
  const forward = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", forward, { once: true });
  return {
    signal: controller.signal,
    touch() {
      clearTimeout(idle);
      idle = setTimeout(expire, idleMs);
    },
    /** What an exception thrown while this deadline was running means. */
    classify(e: unknown): LlmError {
      if (e instanceof LlmError) return e;
      if (signal?.aborted) return new LlmError("annullata", "Richiesta annullata");
      if (timedOut) return new LlmError("timeout", "Il modello non ha risposto in tempo: riprova");
      return new LlmError("rete", "Impossibile contattare OpenRouter: riprova tra poco");
    },
    clear() {
      clearTimeout(idle);
      clearTimeout(total);
      signal?.removeEventListener("abort", forward);
    },
  };
}

export function createOpenRouterClient(options: OpenRouterOptions): LlmPort {
  const doFetch = options.fetch ?? fetch;
  const base = (options.baseUrl ?? OPENROUTER_BASE_URL).replace(/\/+$/, "");
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = options.log ?? ((line: string) => console.info(line));

  function body(request: ChatRequest, stream: boolean): string {
    // not part of the wire format
    const { timeoutMs, signal, ...rest } = request;
    void timeoutMs;
    void signal;
    return JSON.stringify({
      ...rest,
      // never let a caller route mail to a provider that keeps or trains on it
      provider: { ...rest.provider, data_collection: "deny" },
      usage: { include: true },
      ...(stream ? { stream: true } : {}),
    });
  }

  /** The 2xx response, retrying 429 and 5xx; the deadline restarts at every attempt. */
  async function send(request: ChatRequest, stream: boolean) {
    const ms = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const payload = body(request, stream);
    for (let attempt = 0; ; attempt++) {
      const started = Date.now();
      const limit = deadline(request.signal, ms, stream ? ms * 3 : ms);
      const done = (status: string | number) =>
        log(`[openrouter] model=${request.model} status=${status} ms=${Date.now() - started}`);
      let res: Response;
      try {
        res = await doFetch(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": options.referer ?? publicBaseUrl(),
            "X-Title": "inKarma CRM",
          },
          body: payload,
          signal: limit.signal,
        });
      } catch (e) {
        const error = limit.classify(e);
        limit.clear();
        done(error.kind);
        throw error;
      }
      done(res.status);
      if (res.ok) return { res, limit };

      const retryable = res.status === 429 || res.status >= 500;
      const after = retryAfterMs(res.headers.get("retry-after"));
      const detail = await res.text().catch(() => "");
      limit.clear();
      if (!retryable || attempt >= RETRIES || request.signal?.aborted) throw errorFor(res.status, request.model, detail);
      await sleep(Math.min(after ?? 1000 * 3 ** attempt, MAX_RETRY_WAIT_MS));
      if (request.signal?.aborted) throw new LlmError("annullata", "Richiesta annullata");
    }
  }

  return {
    async chat(request) {
      const { res, limit } = await send(request, false);
      let raw: RawResponse;
      try {
        raw = (await res.json()) as RawResponse;
      } catch (e) {
        throw limit.classify(e);
      } finally {
        limit.clear();
      }
      const failed = embeddedError(raw, request.model);
      if (failed) throw failed;
      const choice = raw.choices?.[0];
      if (!choice?.message) throw new LlmError("risposta", "Il modello non ha risposto: riprova");
      return {
        model: raw.model ?? request.model,
        content: choice.message.content ?? "",
        toolCalls: (choice.message.tool_calls ?? []).map((c, i) => ({
          id: c.id ?? `call_${i}`,
          type: "function" as const,
          function: { name: c.function?.name ?? "", arguments: c.function?.arguments ?? "" },
        })),
        finishReason: choice.finish_reason ?? null,
        usage: toUsage(raw.usage),
        ...(choice.message.reasoning_details?.length ? { reasoningDetails: choice.message.reasoning_details } : {}),
      };
    },

    async *chatStream(request) {
      const { res, limit } = await send(request, true);
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let content = "";
      let model = request.model;
      let finishReason: string | null = null;
      let usage: ChatUsage = ZERO_USAGE;
      let complete = false;
      const calls = new Map<number, ToolCall>();
      const reasoning: Record<string, unknown>[] = [];

      /** One SSE line → the new text, if any. `: OPENROUTER PROCESSING` comments are skipped. */
      const handle = (line: string): string => {
        if (!line.startsWith("data:")) return "";
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          complete = true;
          return "";
        }
        let raw: RawResponse;
        try {
          raw = JSON.parse(data) as RawResponse;
        } catch {
          return "";
        }
        const failed = embeddedError(raw, request.model);
        if (failed) throw failed;
        if (raw.model) model = raw.model;
        if (raw.usage) usage = toUsage(raw.usage);
        const choice = raw.choices?.[0];
        if (!choice) return "";
        if (choice.finish_reason) finishReason = choice.finish_reason;
        pushReasoning(reasoning, choice.delta?.reasoning_details);
        for (const c of choice.delta?.tool_calls ?? []) {
          const index = c.index ?? 0;
          const call = calls.get(index) ?? { id: `call_${index}`, type: "function" as const, function: { name: "", arguments: "" } };
          if (c.id) call.id = c.id;
          if (c.function?.name) call.function.name = c.function.name;
          if (c.function?.arguments) call.function.arguments += c.function.arguments;
          calls.set(index, call);
        }
        const text = choice.delta?.content ?? "";
        content += text;
        return text;
      };

      try {
        if (!reader) throw new LlmError("risposta", "Il modello non ha risposto: riprova");
        while (!complete) {
          let chunk: Awaited<ReturnType<typeof reader.read>>;
          try {
            chunk = await reader.read();
          } catch (e) {
            throw limit.classify(e);
          }
          limit.touch();
          buffer += decoder.decode(chunk.value, { stream: !chunk.done });
          const lines = buffer.split(/\r?\n/);
          buffer = chunk.done ? "" : (lines.pop() ?? "");
          for (const line of lines) {
            const text = handle(line);
            if (text) yield { type: "content", text };
          }
          if (chunk.done) break;
        }
        // a connection cut halfway through is not an answer
        if (!complete && !finishReason) throw new LlmError("rete", "La risposta di OpenRouter si è interrotta: riprova");
        yield {
          type: "done",
          response: {
            model,
            content,
            toolCalls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c),
            finishReason,
            usage,
            ...(reasoning.length ? { reasoningDetails: reasoning } : {}),
          },
        };
      } finally {
        limit.clear();
        // also when the consumer stops early: closes the connection upstream
        void reader?.cancel().catch(() => {});
      }
    },
  };
}

/** True when the assistant can be used: a key on the server, or the test fake. */
export function isAiConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return env.OPENROUTER_TRANSPORT === "fake" || !!env.OPENROUTER_API_KEY?.trim();
}

/** null = the assistant is off (no `OPENROUTER_API_KEY`). */
export function getLlm(env: Record<string, string | undefined> = process.env): LlmPort | null {
  if (!isAiConfigured(env)) return null;
  if (env.OPENROUTER_TRANSPORT === "fake") return fakeLlm();
  return createOpenRouterClient({ apiKey: env.OPENROUTER_API_KEY!.trim() });
}
