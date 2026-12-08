"use client";

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { LOCALE_COOKIE, type Locale } from "./locales.ts";
import { tFor } from "./translate.ts";
import { makeFormat } from "./format.ts";
import type { Namespace } from "./define.ts";

const LocaleContext = createContext<Locale>("it");

export function LocaleProvider({
  locale,
  children,
  persist = true,
}: {
  locale: Locale;
  children: ReactNode;
  persist?: boolean;
}) {
  useEffect(() => {
    if (!persist) return;
    const current = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
      ?.slice(LOCALE_COOKIE.length + 1);
    if (current !== locale) {
      const secure = location.protocol === "https:" ? "; secure" : "";
      document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax${secure}`;
    }
  }, [locale, persist]);

  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function useT<T>(ns: Namespace<T>) {
  const locale = useLocale();
  return useMemo(() => tFor(ns, locale), [ns, locale]);
}

export function useFormat() {
  const locale = useLocale();
  return useMemo(() => makeFormat(locale), [locale]);
}
