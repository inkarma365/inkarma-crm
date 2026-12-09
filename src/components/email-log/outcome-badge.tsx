import { Badge } from "@/components/ui/badge";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/email-log";
import { tFor } from "@/i18n/translate";
import { emailOutcome, type EmailLogStatus, type EmailTransport } from "@/domain/email-log";

const TONES = {
  inviata: "border-green-600/40 bg-green-500/10 text-green-800 dark:text-green-400",
  errore: "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-400",
  sconosciuta: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400",
  outbox: "bg-muted text-muted-foreground",
  in_invio: "bg-muted text-muted-foreground",
};

export function OutcomeBadge({ status, transport, locale = "it" }: { status: EmailLogStatus; transport: EmailTransport; locale?: Locale }) {
  const outcome = emailOutcome(status, transport);
  return (
    <Badge variant="outline" className={TONES[outcome]}>
      {tFor(messages, locale)(`outcome.${outcome}`)}
    </Badge>
  );
}
