/** The triage answer as readable fields («term, value»), for the model test. */
import type { Category, Priority, SuggestedAction, Triage } from "@/domain/mail/types";
import { formatDate } from "@/lib/format";

const ACTIONS: Record<SuggestedAction, string> = {
  rispondi: "Rispondere",
  leggi: "Leggere",
  archivia: "Archiviare",
  disiscriviti: "Disiscriversi",
  segnala_spam: "Segnalare come spam",
  nessuna: "Nessuna",
};

const yesNo = (v: boolean) => (v ? "Sì" : "No");

export function triageRows(
  triage: Triage,
  labels: { category: Record<Category, string>; priority: Record<Priority, string> },
): [string, string][] {
  const rows: [string, string][] = [
    ["Riassunto", triage.summary],
    ["Categoria", labels.category[triage.category]],
    ["Importanza", labels.priority[triage.priority]],
    ["Perché", triage.reason],
    ["Serve risposta", yesNo(triage.needsReply)],
    ["Spam", yesNo(triage.isSpam)],
    ["Phishing", yesNo(triage.isPhishing)],
    ["Cosa fare", ACTIONS[triage.suggestedAction]],
  ];
  if (triage.keyPoints.length) rows.push(["Punti chiave", triage.keyPoints.join("; ")]);
  if (triage.deadline) rows.push(["Scadenza", formatDate(`${triage.deadline}T12:00:00Z`)]);
  rows.push(["Sicurezza del giudizio", `${Math.round(triage.confidence * 100)}%`], ["Lingua", triage.language]);
  return rows;
}
