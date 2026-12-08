import { z } from "zod";
import type { Namespace } from "./define.ts";
import type { Locale } from "./locales.ts";
import { ref, renderRef, type MessageRef } from "./ref.ts";
import type { Params, TextKey } from "./translate.ts";
// Identical Italian messages share a key; the most recent registration wins.
const messages = new Map<string, MessageRef>();
export function vmsg<T>(ns: Namespace<T>, key: TextKey<T>, params?: Params): string { const reference = ref(ns, key, params); const value = renderRef(reference, "it"); if (!params || messages.size < 5000) messages.set(value, reference); return value; }
export function localizeZodIssue(issue: z.core.$ZodIssue, locale: Locale): string {
  if (locale === "it") return issue.message;
  const reference = messages.get(issue.message);
  if (reference) return renderRef(reference, locale);
  const input = { ...issue, input: undefined };
  const italian = z.locales.it().localeError?.(input as Parameters<NonNullable<ReturnType<typeof z.locales.it>["localeError"]>>[0]);
  const english = z.locales.en().localeError?.(input as Parameters<NonNullable<ReturnType<typeof z.locales.en>["localeError"]>>[0]);
  const defaultInvalidType = issue.code === "invalid_type" && /^(?:Invalid input: expected .+, received |Input non valido: atteso .+, ricevuto )/.test(issue.message);
  if (!defaultInvalidType && (typeof italian === "string" ? italian : italian?.message) !== issue.message && (typeof english === "string" ? english : english?.message) !== issue.message) return issue.message;
  if (issue.code === "invalid_type") {
    const types: Record<string, string> = { string: "tekst", number: "broj", boolean: "logička vrijednost", date: "datum", array: "polje", object: "objekt", null: "null", undefined: "undefined", bigint: "cijeli broj", symbol: "simbol" };
    return `Neispravan unos: očekuje se ${types[issue.expected] ?? issue.expected}`;
  }
  const result = z.locales.hr().localeError?.(input as Parameters<NonNullable<ReturnType<typeof z.locales.hr>["localeError"]>>[0]);
  return typeof result === "string" ? result : result?.message ?? issue.message;
}
