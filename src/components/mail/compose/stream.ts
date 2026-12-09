/**
 * Client of `POST /api/posta/bozze/genera`: server-sent events read from the body of a `fetch`
 * (an `EventSource` cannot POST). Aborting the signal closes the request, which stops the model.
 */
import type { DraftGenerateInput } from "@/domain/mail/validation";
import type { Locale } from "@/i18n/locales";
import mailCompose from "@/i18n/messages/mail-compose";
import { tFor } from "@/i18n/translate";
import type { DraftEvent } from "@/server/ai/draft-generate";

export type { DraftEvent };

export type GenerateOptions = {
  onEvent: (event: DraftEvent) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** The language of the messages written here (default Italian). */
  locale?: Locale;
};

export const GENERATION_FAILED = tFor(mailCompose, "it")("errors.generationFailed");

/** Splits the text received so far into complete events and the unfinished rest. */
export function parseEvents(buffer: string): { events: DraftEvent[]; rest: string } {
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? "";
  const events: DraftEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue; // comments and pings
    try {
      events.push(JSON.parse(data) as DraftEvent);
    } catch {
      // a broken event is skipped: `done` carries the whole text anyway
    }
  }
  return { events, rest };
}

/** Resolves when the stream ends; rejects only on abort or a broken connection. */
export async function streamDraft(
  input: DraftGenerateInput,
  { onEvent, signal, fetchImpl = fetch, locale = "it" }: GenerateOptions,
): Promise<void> {
  const res = await fetchImpl("/api/posta/bozze/genera", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!res.ok || !res.body) {
    const answer = (await res.json().catch(() => null)) as { error?: string } | null;
    onEvent({ type: "error", message: answer?.error ?? tFor(mailCompose, locale)("errors.generationFailed") });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseEvents(buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
  }
}
