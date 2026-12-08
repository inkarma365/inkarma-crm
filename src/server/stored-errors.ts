// Error texts saved in the database are Italian (domain.whoisError, reminder and share email errors).
// This turns the known ones into the operator's language when they are shown.
import messages from "@/i18n/messages/server-stored";
import type { Locale } from "@/i18n/locales";
import { tFor, type TextKey } from "@/i18n/translate";

const known = new Map<string, TextKey<typeof messages.it>>(
  (["lookup", "email"] as const).flatMap((group) =>
    Object.entries(messages.it[group]).map(([key, text]) => [text, `${group}.${key}` as TextKey<typeof messages.it>] as const),
  ),
);

/** The stored text in `locale`; an unknown text is returned as it is. */
export function localizeStoredError(text: string, locale: Locale): string {
  const key = known.get(text);
  return key ? tFor(messages, locale)(key) : text;
}
