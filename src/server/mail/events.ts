/**
 * In-process bus of mail changes (docs/posta/DESIGN.md «Tempo reale»): the sync and the actions
 * publish, the SSE route subscribes. Kept on globalThis so the route bundles and the worker share it.
 * Listeners filter by the mailboxes their user may see.
 */
import type { MailEvent } from "@/domain/mail/types";

export type { MailEvent, MailEventType } from "@/domain/mail/types";

type Listener = (event: MailEvent) => void;

const g = globalThis as { __crmMailListeners?: Set<Listener> };
const listeners = () => (g.__crmMailListeners ??= new Set<Listener>());

export function publishMailEvent(event: MailEvent): void {
  for (const listener of [...listeners()]) {
    try {
      listener(event);
    } catch (e) {
      console.error("[mail:events]", e); // one broken subscriber must not stop the others
    }
  }
}

/** Returns the function that unsubscribes. */
export function subscribeMailEvents(listener: Listener): () => void {
  const entry: Listener = (event) => listener(event);
  listeners().add(entry);
  return () => {
    listeners().delete(entry);
  };
}
