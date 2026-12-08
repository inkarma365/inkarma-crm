/** The triage answer as readable fields («term, value»), for the model test. */
import type { Category, Priority, Triage } from "@/domain/mail/types";
import type { Locale } from "@/i18n/locales";
import labelsNs from "@/i18n/messages/labels";
import rowsNs from "@/i18n/messages/mailset-triage-rows";
import { tFor } from "@/i18n/translate";
import { formatDate } from "@/lib/format";

export function triageRows(
  triage: Triage,
  labels: { category: Record<Category, string>; priority: Record<Priority, string> },
  locale: Locale = "it",
): [string, string][] {
  const t = tFor(rowsNs, locale);
  const yesNo = (v: boolean) => t(v ? "yes" : "no");
  const rows: [string, string][] = [
    [t("summary"), triage.summary],
    [t("category"), labels.category[triage.category]],
    [t("priority"), labels.priority[triage.priority]],
    [t("reason"), triage.reason],
    [t("needsReply"), yesNo(triage.needsReply)],
    [t("spam"), yesNo(triage.isSpam)],
    [t("phishing"), yesNo(triage.isPhishing)],
    [t("action"), tFor(labelsNs, locale)(`mail.suggestedAction.${triage.suggestedAction}`)],
  ];
  if (triage.keyPoints.length) rows.push([t("keyPoints"), triage.keyPoints.join("; ")]);
  if (triage.deadline) rows.push([t("deadline"), formatDate(`${triage.deadline}T12:00:00Z`, locale)]);
  rows.push([t("confidence"), `${Math.round(triage.confidence * 100)}%`], [t("language"), triage.language]);
  return rows;
}
