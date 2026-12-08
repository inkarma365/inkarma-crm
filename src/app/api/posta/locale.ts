import { getLocale } from "@/i18n/server";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import apiMessages from "@/i18n/messages/mailsrv-api";

/** Route handlers can also be called directly by unit tests without a Next request scope. */
export async function mailLocale(): Promise<Locale> {
  try {
    return await getLocale();
  } catch {
    return "it";
  }
}

export async function mailApiT() {
  return tFor(apiMessages, await mailLocale());
}
