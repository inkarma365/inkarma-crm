// Server-only module: request APIs must never be imported by client components.
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { NEXT_PATH_HEADER } from "@/lib/safe-next";
import { isCustomerPath, isLocale, localeFromAcceptLanguage, LOCALE_COOKIE, type Locale } from "./locales.ts";
import { tFor } from "./translate.ts";
import { makeFormat } from "./format.ts";
import type { Namespace } from "./define.ts";
let userLocaleResolver: () => Promise<Locale | null> = async () => null;
export function setUserLocaleResolver(fn: () => Promise<Locale | null>) { userLocaleResolver = fn; }
export const getLocale = cache(async (): Promise<Locale> => { const user = await userLocaleResolver(); if (isLocale(user)) return user; const cookie = (await cookies()).get(LOCALE_COOKIE)?.value; if (isLocale(cookie)) return cookie; return localeFromAcceptLanguage((await headers()).get("accept-language")); });
export async function getUiLocale(): Promise<Locale> { const path = (await headers()).get(NEXT_PATH_HEADER); return path && isCustomerPath(path) ? "it" : getLocale(); }
export async function getT<T>(ns: Namespace<T>) { return tFor(ns, await getUiLocale()); }
export async function getFormat() { return makeFormat(await getUiLocale()); }
