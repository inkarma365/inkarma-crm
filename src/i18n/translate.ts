import { PLURAL, type Namespace, type Plural } from "./define.ts";
import { INTL_TAG, type Locale } from "./locales.ts";

type Paths<T, Kind> = {
  [K in keyof T & string]: T[K] extends Kind
    ? K
    : T[K] extends object
      ? T[K] extends Plural
        ? never
        : `${K}.${Paths<T[K], Kind>}`
      : never;
}[keyof T & string];

export type TextKey<T> = Paths<T, string>;
export type PluralKey<T> = Paths<T, Plural>;
export type Params = Record<string, string | number>;
export type Translator<T> = {
  (key: TextKey<T>, params?: Params): string;
  plural(key: PluralKey<T>, count: number, params?: Params): string;
};

function lookup(value: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined),
      value,
    );
}

const pluralRules = {
  it: new Intl.PluralRules(INTL_TAG.it),
  hr: new Intl.PluralRules(INTL_TAG.hr),
};
const countFormats = {
  it: new Intl.NumberFormat(INTL_TAG.it),
  hr: new Intl.NumberFormat(INTL_TAG.hr),
};

function interpolate(value: string, params?: Params): string {
  return value.replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, (match, key: string) => {
    if (params?.[key] !== undefined) return String(params[key]);
    if (process.env.NODE_ENV !== "production") console.warn(`Missing translation parameter: ${key}`);
    return match;
  });
}

export function tFor<T>(ns: Namespace<T>, locale: Locale): Translator<T> {
  const t = ((key: TextKey<T>, params?: Params) => {
    const translated = lookup(ns[locale], key);
    const fallback = lookup(ns.it, key);
    return interpolate(
      typeof translated === "string" && translated ? translated : String(fallback ?? key),
      params,
    );
  }) as Translator<T>;

  t.plural = (key, count, params) => {
    const source = lookup(ns[locale], key) as Plural | undefined;
    const fallback = lookup(ns.it, key) as Plural | undefined;
    const category = pluralRules[locale].select(count) as "one" | "few" | "other";
    const value =
      (source?.[PLURAL] && source[category]) || fallback?.[category] || fallback?.other || String(key);
    return interpolate(value, { ...params, count: countFormats[locale].format(count) });
  };

  return t;
}
