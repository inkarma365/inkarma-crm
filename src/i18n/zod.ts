import { z } from "zod";
import type { Namespace } from "./define.ts";
import type { Locale } from "./locales.ts";
import { ref, renderRef, type MessageRef } from "./ref.ts";
import type { Params, TextKey } from "./translate.ts";

// Identical Italian messages share a key; the most recent registration wins.
const messages = new Map<string, MessageRef>();

export function vmsg<T>(ns: Namespace<T>, key: TextKey<T>, params?: Params): string {
  const reference = ref(ns, key, params);
  const value = renderRef(reference, "it");
  if (!params || messages.size < 5000) messages.set(value, reference);
  return value;
}

type LocaleError = (issue: never) => string | { message: string } | undefined;

function zodMessage(
  locale: ReturnType<typeof z.locales.it>,
  issue: z.core.$ZodIssue,
): string | undefined {
  const error = (locale.localeError as unknown as LocaleError | undefined)?.(issue as never);
  return typeof error === "string" ? error : error?.message;
}

const INVALID_TYPE_NAMES: Record<string, string> = {
  string: "tekst",
  number: "broj",
  boolean: "logička vrijednost",
  date: "datum",
  array: "polje",
  object: "objekt",
  null: "null",
  undefined: "undefined",
  bigint: "cijeli broj",
  symbol: "simbol",
};

export function localizeZodIssue(issue: z.core.$ZodIssue, locale: Locale): string {
  if (locale === "it") return issue.message;

  const reference = messages.get(issue.message);
  if (reference) return renderRef(reference, locale);

  const input = { ...issue, input: undefined } as z.core.$ZodIssue;
  const italian = zodMessage(z.locales.it(), input);
  const english = zodMessage(z.locales.en(), input);
  const defaultInvalidType =
    issue.code === "invalid_type" &&
    /^(?:Invalid input: expected .+, received |Input non valido: atteso .+, ricevuto )/.test(
      issue.message,
    );

  // A custom message that is neither registered nor a zod default stays as it is.
  if (!defaultInvalidType && italian !== issue.message && english !== issue.message) {
    return issue.message;
  }

  if (issue.code === "invalid_type") {
    const expected = INVALID_TYPE_NAMES[issue.expected] ?? issue.expected;
    return `Neispravan unos: očekuje se ${expected}`;
  }

  return zodMessage(z.locales.hr(), input) ?? issue.message;
}

/** A message already turned into text (domain `MSG`, address checks): translated when `vmsg` registered it. */
export function localizeMessage(message: string, locale: Locale): string {
  const reference = locale === "it" ? undefined : messages.get(message);
  return reference ? renderRef(reference, locale) : message;
}
