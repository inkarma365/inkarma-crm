/** Shared setup of the assistant tests: the two mailboxes of the mail kit and scriptable models. */
import { fakeLlm } from "@/server/ai/fake-llm";
import type { AiDeps } from "@/server/ai/deps";
import type { ChatRequest, ChatResponse, LlmPort } from "@/server/ai/openrouter";
import type { PushMessage } from "@/server/push";
import { NOW } from "./mail-drafts-kit";

export const answer = (content: string, extra: Partial<ChatResponse> = {}): ChatResponse => ({
  model: "example/modello-di-prova",
  content,
  toolCalls: [],
  finishReason: "stop",
  usage: { promptTokens: 100, completionTokens: 20, cachedTokens: 0, costUsd: 0.01 },
  ...extra,
});

export const triageJson = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    category: "commerciale",
    priority: 2,
    needsReply: false,
    isSpam: false,
    isPhishing: false,
    confidence: 0.95,
    summary: "Chiede un preventivo",
    keyPoints: [],
    deadline: null,
    suggestedAction: "rispondi",
    reason: "Possibile cliente",
    language: "it",
    ...extra,
  });

/** Records every request; answers with the fake model unless a script says otherwise. */
export function spyLlm(script?: (request: ChatRequest, call: number) => ChatResponse | Error) {
  const requests: ChatRequest[] = [];
  const fake = fakeLlm({ delayMs: 0 });
  const next = (request: ChatRequest) => {
    requests.push(request);
    const out = script?.(request, requests.length - 1);
    if (out instanceof Error) throw out;
    return out;
  };
  const llm: LlmPort = {
    async chat(request) {
      return next(request) ?? fake.chat(request);
    },
    async *chatStream(request) {
      const scripted = next(request);
      if (!scripted) return yield* fake.chatStream(request);
      if (scripted.content) yield { type: "content", text: scripted.content };
      yield { type: "done", response: scripted };
    },
  };
  return { llm, requests };
}

export function aiDeps(llm: LlmPort | null, extra: Partial<AiDeps> = {}) {
  const pushed: PushMessage[] = [];
  const moved: [string, string][] = [];
  const deps: AiDeps = {
    now: () => NOW,
    llm,
    sendPush: async (_subscription, message) => {
      pushed.push(message);
      return "ok";
    },
    moveToJunk: async (messageId, folderId) => {
      moved.push([messageId, folderId]);
      return true;
    },
    ...extra,
  };
  return { deps, pushed, moved };
}

/** Everything the model was sent, as one string. */
export const sentText = (request: ChatRequest): string => JSON.stringify(request.messages);
