/** What the assistant needs from outside. The app's `Deps` fits: only `now` is required. */
import type { LlmPort } from "./openrouter";
import { getLlm } from "./openrouter";
import type { SendPush } from "@/server/push";

export type AiDeps = {
  now: () => Date;
  /** Omitted = `getLlm()`; null = the assistant is off. */
  llm?: LlmPort | null;
  /** Omitted = web push. */
  sendPush?: SendPush;
  /** Moves a message to its mailbox's Junk folder. Omitted = the mail actions. */
  moveToJunk?: (messageId: string, junkFolderId: string) => Promise<boolean>;
  /**
   * Applies `moveTo` / `markRead` of rules that could only match once the category was known (the
   * sync already applied the others). Returns true when the message was moved. Omitted = the mail
   * actions.
   */
  applyRuleActions?: (messageId: string, actions: { moveTo?: string; markRead?: boolean }) => Promise<boolean>;
};

export const llmOf = (deps: AiDeps): LlmPort | null => (deps.llm === undefined ? getLlm() : deps.llm);
