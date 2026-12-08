export const LOCALES = ["it", "hr"] as const;
export type Locale = typeof LOCALES[number];
export const DEFAULT_LOCALE: Locale = "it";
export const INTL_TAG: Record<Locale, string> = { it: "it-IT", hr: "hr-HR" };
export const LOCALE_NAMES = { it: "Italiano", hr: "Hrvatski" } as const;
export const LOCALE_COOKIE = "crm_locale";
export function isLocale(value: unknown): value is Locale { return value === "it" || value === "hr"; }
export function localeFromAcceptLanguage(header: string | null): Locale {
  const choices = (header ?? "").split(",").map((part, index) => { const [tag, ...options] = part.trim().split(";"); const q = options.find((option) => /^\s*q=/i.test(option)); return { tag: tag.toLowerCase().split("-")[0], quality: q ? Number(q.split("=")[1]) : 1, index }; }).filter(({ quality }) => quality > 0 && quality <= 1).sort((a, b) => b.quality - a.quality || a.index - b.index);
  return choices.find(({ tag }) => isLocale(tag))?.tag === "hr" ? "hr" : "it";
}

/** Customer-facing pages remain Italian, independently of the device language. */
export function isCustomerPath(path: string): boolean {
  return ["/s/", "/firma/", "/t/", "/preventivo-", "/preventivo/", "/api/t/", "/api/preventivo/"].some((prefix) => path.startsWith(prefix)) || path === "/tickets" || path.startsWith("/tickets/") || path === "/health" || path.startsWith("/health/");
}
