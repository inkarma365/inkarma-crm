import type { NewsRelease } from "@/domain/news";
import { INTL_TAG, type Locale } from "@/i18n/locales";

/**
 * The releases as plain reading: date, title, then one short paragraph per change. `releases` are
 * already in the viewer's language (see localizedNews); `locale` only formats the dates.
 */
export function NewsList({
  releases,
  heading: Heading = "h2",
  locale = "it",
}: {
  releases: NewsRelease[];
  heading?: "h2" | "h3";
  locale?: Locale;
}) {
  const dateLabel = (key: string) =>
    new Intl.DateTimeFormat(INTL_TAG[locale], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${key}T00:00:00Z`),
    );
  return (
    <div className="grid gap-6">
      {releases.map((r) => (
        <section key={r.n} aria-labelledby={`novita-${r.n}`}>
          <p className="text-xs font-medium text-muted-foreground">{dateLabel(r.date)}</p>
          <Heading id={`novita-${r.n}`} className="text-base font-semibold">
            {r.title}
          </Heading>
          <ul className="mt-3 grid gap-3">
            {r.items.map((i) => (
              <li key={i.title} className="border-l-2 border-brand/50 pl-3">
                <p className="text-sm font-medium">{i.title}</p>
                <p className="text-sm leading-relaxed text-muted-foreground">{i.text}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
