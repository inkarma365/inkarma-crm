/**
 * The AI texts of a triage (summary, key points, reason) in the language of the viewer. The model
 * writes Italian; a second pass adds the Croatian version under `i18n.hr`. Messages triaged before
 * that have no `i18n` at all, so every read is optional: the Italian text is the fallback.
 */
import type { Triage } from "@/domain/mail/types";
import { renderMailReason } from "@/i18n/messages/mailsrv-reasons";
import type { Locale } from "@/i18n/locales";

export type TriageHr = { summary?: string; keyPoints?: string[]; reason?: string };
export type TriageI18n = { i18n?: { hr?: TriageHr } };

export type TriageTexts = { summary: string; keyPoints: string[]; reason: string };

export function triageTexts(triage: (Pick<Triage, "summary" | "keyPoints" | "reason"> & TriageI18n & Pick<Triage, "reasonRef">) | null | undefined, locale: Locale): TriageTexts {
  const hr = locale === "hr" ? triage?.i18n?.hr : undefined;
  return {
    summary: hr?.summary || triage?.summary || "",
    keyPoints: hr?.keyPoints?.length ? hr.keyPoints : (triage?.keyPoints ?? []),
    reason: hr?.reason || renderMailReason(triage?.reasonRef, triage?.reason || "", locale),
  };
}

/** The one-line summary of a list row: `summaryHr` is added to the list items together with the triage. */
export function rowSummary(row: { summary: string | null; summaryHr?: string | null }, locale: Locale): string | null {
  return (locale === "hr" && row.summaryHr) || row.summary;
}

/** The summary of a message: the list item column first (it is what the list shows), else the triage one. */
export function messageSummary(
  message: { summary: string | null; triage: (Pick<Triage, "summary"> & TriageI18n) | null },
  locale: Locale,
): string | undefined {
  const hr = locale === "hr" ? message.triage?.i18n?.hr?.summary : undefined;
  return hr || (message.summary ?? message.triage?.summary);
}

/**
 * The «to verify» notes of a draft in Croatian, when the draft has them (`aiNotesHr`, same order and
 * length as `aiNotes`). Undefined: show the Italian notes. Drafts written before the translation was
 * added have no `aiNotesHr`.
 */
export function noteLabels(draft: { aiNotes: string[]; aiNotesHr?: string[] | null }, locale: Locale): string[] | undefined {
  const hr = locale === "hr" ? draft.aiNotesHr : undefined;
  return hr && hr.length === draft.aiNotes.length ? hr : undefined;
}

/** The assistant's summary of the email a draft answers (`summaryHr` when the viewer is Croatian and it exists). */
export function originalSummary(original: { summary: string | null; summaryHr?: string | null }, locale: Locale): string | null {
  return (locale === "hr" && original.summaryHr) || original.summary;
}
