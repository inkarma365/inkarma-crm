"use client";

import { useEffect, useState } from "react";
import { isCustomerPath, isLocale, LOCALE_COOKIE, type Locale } from "@/i18n/locales";

/**
 * The language the browser last used on this CRM (the `crm_locale` cookie, written by the layout),
 * for screens that render without the server layout: the error page replacing the root layout,
 * the offline page (precached, static). Italian when nothing is known.
 */
export function browserLocale(): Locale {
  try {
    if (typeof location !== "undefined" && isCustomerPath(location.pathname)) return "it";
    const value = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
      ?.slice(LOCALE_COOKIE.length + 1);
    if (isLocale(value)) return value;
    return navigator.language?.toLowerCase().startsWith("hr") ? "hr" : "it";
  } catch {
    return "it";
  }
}

/** Italian on the first render (as the server sent it), then the browser's language. */
export function useBrowserLocale(): Locale {
  const [locale, setLocale] = useState<Locale>("it");
  useEffect(() => {
    // reading the cookie after hydration
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocale(browserLocale());
  }, []);
  return locale;
}
