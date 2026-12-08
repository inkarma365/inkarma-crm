"use client";

/** The browser side of a draft: the server actions, the attachment routes and the generation stream. */
import {
  approveDraftAction,
  cancelSendAction,
  discardDraftAction,
  loadDraftAction,
  retrySendAction,
  saveDraftAction,
} from "@/app/(app)/posta/compose-actions";
import type { DraftApi } from "./session";
import { streamDraft } from "./stream";

const base = (id: string) => `/api/posta/bozze/${encodeURIComponent(id)}/allegati`;

async function attachmentRequest(url: string, init: RequestInit): ReturnType<DraftApi["upload"]> {
  const res = await fetch(url, init);
  const answer = await res.json().catch(() => null);
  return answer ?? { ok: false, error: "Caricamento non riuscito: riprova" };
}

export const draftApi: DraftApi = {
  load: loadDraftAction,
  save: saveDraftAction,
  approve: approveDraftAction,
  cancel: cancelSendAction,
  retry: retrySendAction,
  discard: discardDraftAction,
  upload: (id, file) => {
    const form = new FormData();
    form.append("file", file);
    return attachmentRequest(base(id), { method: "POST", body: form });
  },
  removeAttachment: (id, attachmentId) => attachmentRequest(`${base(id)}/${encodeURIComponent(attachmentId)}`, { method: "DELETE" }),
  generate: streamDraft,
};

/** Tells the rest of the client (nav badge, panels) that drafts changed. */
export const DRAFTS_EVENT = "mail:drafts";

export function announceDrafts(): void {
  window.dispatchEvent(new CustomEvent(DRAFTS_EVENT));
}
