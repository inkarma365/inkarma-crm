/**
 * The reply composer of the desk as plain data: the Posta draft behind a ticket reply with the fixed
 * portal footer split off the text (the footer is shown read-only and re-added on every save).
 * SERVER ONLY (it reads the ticket); the result is serialisable for the client.
 */
import type { DraftView } from "@/server/mail/drafts";
import type { TicketRow } from "./core";
import { stripReplyFooter, ticketReplyFooter } from "./replies";

export type ReplyDraftDto = {
  id: string;
  version: number;
  status: DraftView["status"];
  /** What the person writes, without the footer. */
  text: string;
  footer: string;
  origin: DraftView["origin"];
  /** The assistant's remarks on its own draft. */
  notes: string[];
  /** The text is the assistant's and nobody changed it. */
  untouchedAi: boolean;
  attachments: DraftView["attachments"];
  sendAt: number | null;
  error: string | null;
  warning: string | null;
};

export function toReplyDraft(t: Pick<TicketRow, "number" | "publicToken">, d: DraftView): ReplyDraftDto {
  return {
    id: d.id,
    version: d.version,
    status: d.status,
    text: stripReplyFooter(d.body),
    footer: ticketReplyFooter(t),
    origin: d.origin,
    notes: d.aiNotes ?? [],
    untouchedAi: d.origin === "ai" && !d.editedByUser,
    attachments: d.attachments,
    sendAt: d.sendAt ? d.sendAt.getTime() : null,
    error: d.error,
    warning: d.warning,
  };
}

