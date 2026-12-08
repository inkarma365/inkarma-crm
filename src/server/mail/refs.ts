/**
 * Serializable references to the server-side error texts of the mail, AI and ticket modules.
 *
 * A `UserError.ref` points at a namespace object and cannot cross a server-action or JSON boundary.
 * Results that do cross it (`ActionResult.failed[].ref`, `UnsubscribeResult.messageRef`, …) carry an
 * `ErrorRef` instead: the namespace by name, the key and the parameters. The action layer renders it with
 * `renderErrorRef(ref, italianText, await getLocale())`; the Italian text stays the fallback.
 */
import type { Namespace } from "@/i18n/define";
import type { Locale } from "@/i18n/locales";
import mailErrors from "@/i18n/messages/mailsrv-errors";
import type { MessageRef } from "@/i18n/ref";
import { tFor, type Params } from "@/i18n/translate";

export type ErrorRef = { ns: string; key: string; params?: Params };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const REGISTRY = new Map<string, Namespace<any>>(
  [mailErrors].map((ns) => [ns.name, ns] as const),
);

/** The serializable form of a server-local reference. */
export function errorRef(reference: MessageRef | undefined): ErrorRef | undefined {
  if (!reference || !REGISTRY.has(reference.ns.name)) return undefined;
  return { ns: reference.ns.name, key: reference.key, ...(reference.params ? { params: reference.params } : {}) };
}

/** The text in `locale`; `fallback` (the Italian text) when the reference is missing or unknown. */
export function renderErrorRef(reference: ErrorRef | undefined, fallback: string, locale: Locale): string {
  const ns = reference && REGISTRY.get(reference.ns);
  if (!reference || !ns) return fallback;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (tFor(ns, locale) as any)(reference.key, reference.params);
}
