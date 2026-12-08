import { ZodError } from "zod";
import type { Namespace } from "@/i18n/define";
import type { Locale } from "@/i18n/locales";
import common from "@/i18n/messages/common";
import { ref, renderRef, type MessageRef } from "@/i18n/ref";
import { tFor, type Params, type TextKey } from "@/i18n/translate";
import { localizeZodIssue } from "@/i18n/zod";

/**
 * A business error whose message can be shown to the user as-is. `message` is always the Italian
 * text (logs and tests); `ref`, when set, lets the UI render the same message in the user's language.
 */
export class UserError extends Error {
  ref?: MessageRef;
  constructor(message: string, ref?: MessageRef) {
    super(message);
    this.name = "UserError";
    this.ref = ref;
  }
}

/** A business-rule failure tied to one input field (`null` = whole form). Message in Italian, `ref` optional. */
export class IntakeFieldError extends Error {
  field: string | null;
  ref?: MessageRef;
  constructor(field: string | null, message: string, ref?: MessageRef) {
    super(message);
    this.name = "IntakeFieldError";
    this.field = field;
    this.ref = ref;
  }
}

/** A UserError built from a catalog key: Italian `message`, translatable through `ref`. */
export function userError<T>(ns: Namespace<T>, key: TextKey<T>, params?: Params): UserError {
  const reference = ref(ns, key, params);
  return new UserError(renderRef(reference, "it"), reference);
}

/**
 * Message for the UI: user errors in the requested language (verbatim Italian without a `ref`),
 * validation issues by first message, anything else generic (and logged).
 */
export function userMessage(e: unknown, context: string, locale: Locale = "it"): string {
  if (e instanceof UserError) return e.ref ? renderRef(e.ref, locale) : e.message;
  if (e instanceof ZodError) {
    const issue = e.issues[0];
    if (issue) return localizeZodIssue(issue, locale);
    return tFor(common, locale)("error");
  }
  console.error(`[${context}]`, e);
  return tFor(common, locale)("error");
}
