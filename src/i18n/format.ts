import { it, hr } from "date-fns/locale";
import { INTL_TAG, type Locale } from "./locales.ts";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function makeFormat(locale: Locale) {
  const tag = INTL_TAG[locale];
  const isHr = locale === "hr";

  const dateFormatter = new Intl.DateTimeFormat(tag, {
    timeZone: "Europe/Rome",
    day: isHr ? "numeric" : "2-digit",
    month: isHr ? "numeric" : "2-digit",
    year: "numeric",
  });
  const timeFormatter = new Intl.DateTimeFormat(tag, {
    timeZone: "Europe/Rome",
    hour: "2-digit",
    minute: "2-digit",
  });
  const euroFormatter = new Intl.NumberFormat(tag, {
    style: "currency",
    currency: "EUR",
    useGrouping: "always",
  });

  const date = (d: Date | string) => {
    if (!isHr) return dateFormatter.format(new Date(d));
    // Croatian writes the day and the month without a leading zero.
    return dateFormatter
      .formatToParts(new Date(d))
      .map((part) =>
        part.type === "day" || part.type === "month" ? String(Number(part.value)) : part.value,
      )
      .join("");
  };

  const time = (d: Date | string) => timeFormatter.format(new Date(d));

  const bytes = (n: number | null | undefined) => {
    if (n == null || !Number.isFinite(n) || n < 0) return "—";
    if (n < 1024) return `${Math.round(n)} B`;
    let i = 0;
    while (n >= 1024 && i < UNITS.length - 1) {
      n /= 1024;
      i++;
    }
    let digits = n < 100 ? 1 : 0;
    if (Number(n.toFixed(digits)) >= 1024 && i < UNITS.length - 1) {
      n /= 1024;
      i++;
      digits = 1;
    }
    return `${new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(n)} ${UNITS[i]}`;
  };

  return {
    date,
    time,
    when: (d: Date | string) => `${date(d)} ${isHr ? "u" : "alle"} ${time(d)}`,
    dateTime: (d: Date | string) => `${date(d)} ${time(d)}`,
    euro: (cents: number) => euroFormatter.format(cents / 100),
    number: (n: number, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(tag, options).format(n),
    bytes,
    list: (items: string[]) =>
      new Intl.ListFormat(tag, { style: "long", type: "conjunction" }).format(items),
    dateFnsLocale: isHr ? hr : it,
  };
}
