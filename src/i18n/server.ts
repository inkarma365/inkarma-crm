// Server-only module: request APIs must never be imported by client components.
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { getSessionUser } from "@/lib/session";
import { NEXT_PATH_HEADER } from "@/lib/safe-next";
import {
  isCustomerPath,
  isLocale,
  localeFromAcceptLanguage,
  LOCALE_COOKIE,
  type Locale,
} from "./locales.ts";
import { tFor } from "./translate.ts";
import { makeFormat } from "./format.ts";
import type { Namespace } from "./define.ts";

/** The signed-in user's language, or null (no session, or the session cannot be read). */
async function userLocale(): Promise<Locale | null> {
  try {
    return (await getSessionUser())?.locale ?? null;
  } catch {
    return null;
  }
}

/**
 * Server actions and route handlers are also called directly by unit tests, with no Next request
 * scope: only that case reads as absent. Any other error (Next's dynamic-rendering signal) passes.
 */
async function outsideRequest<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof Error && e.message.includes("outside a request scope")) return null;
    throw e;
  }
}

/** Language of the request: user preference, then cookie, then Accept-Language, then Italian. */
export const getLocale = cache(async (): Promise<Locale> => {
  const user = await userLocale();
  if (isLocale(user)) return user;
  const cookie = (await outsideRequest(cookies))?.get(LOCALE_COOKIE)?.value;
  if (isLocale(cookie)) return cookie;
  return localeFromAcceptLanguage((await outsideRequest(headers))?.get("accept-language") ?? null);
});

/** Like getLocale, but customer-facing pages are always Italian. */
export async function getUiLocale(): Promise<Locale> {
  const path = (await outsideRequest(headers))?.get(NEXT_PATH_HEADER);
  return path && isCustomerPath(path) ? "it" : getLocale();
}

export async function getT<T>(ns: Namespace<T>) {
  return tFor(ns, await getUiLocale());
}

export async function getFormat() {
  return makeFormat(await getUiLocale());
}
