import type { Locale } from "./locales";
import { tFor } from "./translate";
import notifyText from "./messages/notify-text";

/** A complete recovery sentence, selected from raw duration values. */
export function recoveryMessage(minutes: number, locale: Locale, kind: "health" | "site" | "siteAtLeast"): string {
  const t = tFor(notifyText, locale);
  if (minutes < 1) return t(`outageComplete.${kind}Less`);
  if (minutes < 60) return t.plural(`outageComplete.${kind}Minutes`, minutes);
  const hours = Math.floor(minutes / 60);
  const category = (value: number): "One" | "Few" | "Other" => {
    const selected = new Intl.PluralRules(locale).select(value);
    return selected === "one" ? "One" : selected === "few" ? "Few" : "Other";
  };
  if (kind === "health" && hours >= 24) {
    const days = Math.floor(hours / 24);
    return t.plural(`outageComplete.${kind}Days${category(days)}`, hours % 24, { days });
  }
  const remainder = minutes % 60;
  // the plural counts the hours; the key suffix is the category of the minutes
  return t.plural(`outageComplete.${kind}Hours${category(remainder)}`, hours, {
    minuteDisplay: kind === "health" && locale === "it" ? String(remainder).padStart(2, "0") : String(remainder),
  });
}
