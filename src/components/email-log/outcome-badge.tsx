import { Badge } from "@/components/ui/badge";
import { emailOutcome, EMAIL_OUTCOME_LABELS, type EmailLogStatus, type EmailTransport } from "@/domain/email-log";

const TONES = {
  inviata: "border-green-600/40 bg-green-500/10 text-green-800 dark:text-green-400",
  errore: "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-400",
  sconosciuta: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-400",
  outbox: "bg-muted text-muted-foreground",
  in_invio: "bg-muted text-muted-foreground",
};

export function OutcomeBadge({ status, transport }: { status: EmailLogStatus; transport: EmailTransport }) {
  const outcome = emailOutcome(status, transport);
  return (
    <Badge variant="outline" className={TONES[outcome]}>
      {EMAIL_OUTCOME_LABELS[outcome]}
    </Badge>
  );
}
