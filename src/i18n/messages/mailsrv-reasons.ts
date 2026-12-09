import { defineMessages } from "@/i18n/define";
import type { Locale } from "@/i18n/locales";
import { tFor } from "@/i18n/translate";
import type { ReasonRef } from "@/domain/mail/types";

const reasons = defineMessages("mailsrv-reasons", {
  spamScore: "Punteggio antispam {score}",
  automatic: "Notifica automatica senza testo",
  spamSummary: "Il server di posta lo segna come spam",
  automaticSummary: "Notifica automatica",
}, {
  spamScore: "Antispam rezultat {score}",
  automatic: "Automatska obavijest bez teksta",
  spamSummary: "Poslužitelj pošte označio je poruku kao neželjenu",
  automaticSummary: "Automatska obavijest",
});

export function renderMailReason(ref: ReasonRef | undefined, fallback: string, locale: Locale): string {
  if (!ref || ref.ns !== reasons.name || !(ref.key in reasons.it)) return fallback;
  return tFor(reasons, locale)(ref.key as keyof typeof reasons.it, ref.params);
}

export default reasons;
