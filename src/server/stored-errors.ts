// Error texts saved in the database are Italian (domain.whoisError, reminder and share email errors,
// the failures of an approved API request, the email log). This turns the known ones into the
// operator's language when they are shown.
import approvals from "@/i18n/messages/approvals";
import emailLog from "@/i18n/messages/email-log";
import domain from "@/i18n/messages/server-domain";
import files from "@/i18n/messages/server-files";
import messages from "@/i18n/messages/server-stored";
import servicesExtra from "@/i18n/messages/services-extra";
import type { Namespace } from "@/i18n/define";
import type { Locale } from "@/i18n/locales";
import { ref, renderRef, type MessageRef } from "@/i18n/ref";

/** `[namespace, path of the group]`: every text under the group can be found in a stored value. */
const SOURCES: [Namespace<unknown>, string[]][] = [
  [messages, ["lookup", "email"]],
  [approvals, ["error"]],
  [emailLog, ["error", "block"]],
  [servicesExtra, ["stored"]],
  [domain, []],
  [files, []],
];

const exact = new Map<string, MessageRef>();
const templates: { pattern: RegExp; names: string[]; ns: Namespace<unknown>; key: string }[] = [];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PLACEHOLDER = /\{([^{}]+)\}/;

function collect(ns: Namespace<unknown>, value: unknown, key: string) {
  if (typeof value === "string") {
    const parts = value.split(new RegExp(PLACEHOLDER, "g"));
    if (parts.length === 1) {
      if (!exact.has(value)) exact.set(value, ref(ns, key as never));
      return;
    }
    // a text that is almost only placeholders would match anything
    if (parts.filter((_, i) => i % 2 === 0).join("").trim().length < 12) return;
    templates.push({
      pattern: new RegExp(`^${parts.map((p, i) => (i % 2 ? "(.+?)" : escape(p))).join("")}$`),
      names: parts.filter((_, i) => i % 2 === 1),
      ns,
      key,
    });
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collect(ns, v, key ? `${key}.${k}` : k);
  }
}

for (const [ns, groups] of SOURCES) {
  const it = ns.it as Record<string, unknown>;
  for (const group of groups.length ? groups : Object.keys(it)) collect(ns, it[group], group);
}

/** The stored text in `locale`; an unknown text is returned as it is. */
export function localizeStoredError(text: string, locale: Locale): string {
  if (locale === "it") return text;
  const found = exact.get(text);
  if (found) return renderRef(found, locale);
  for (const { pattern, names, ns, key } of templates) {
    const match = pattern.exec(text);
    if (match) return renderRef(ref(ns, key as never, Object.fromEntries(names.map((n, i) => [n, match[i + 1]]))), locale);
  }
  return text;
}
