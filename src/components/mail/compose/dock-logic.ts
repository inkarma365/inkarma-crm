/** Which composer windows are open. Pure. */
import type { DraftKind } from "@/domain/mail/types";

export type ComposeRequest = {
  kind: DraftKind;
  accountId?: string;
  replyToMessageId?: string;
  draftId?: string;
};

export const MAX_WINDOWS = 2;

export type DockWindow = {
  key: string;
  request: ComposeRequest;
  /** Known once the draft is loaded or created. */
  draftId: string | null;
  minimised: boolean;
  expanded: boolean;
};

function matches(w: DockWindow, request: ComposeRequest): boolean {
  if (request.draftId) return w.draftId === request.draftId || w.request.draftId === request.draftId;
  if (request.replyToMessageId) {
    return w.request.replyToMessageId === request.replyToMessageId && w.request.kind === request.kind;
  }
  return false;
}

/**
 * Opens a window, or brings back the one already writing that email. The oldest is closed (its draft
 * stays saved) when there are already `MAX_WINDOWS`.
 */
export function openWindow(
  windows: DockWindow[],
  request: ComposeRequest,
  key: string,
): { windows: DockWindow[]; closed: DockWindow | null } {
  const existing = windows.find((w) => matches(w, request));
  if (existing) {
    return { windows: windows.map((w) => (w === existing ? { ...w, minimised: false } : w)), closed: null };
  }
  const closed = windows.length >= MAX_WINDOWS ? windows[0] : null;
  const next: DockWindow = { key, request, draftId: request.draftId ?? null, minimised: false, expanded: false };
  return { windows: [...windows.filter((w) => w !== closed), next], closed };
}

export const updateWindow = (windows: DockWindow[], key: string, patch: Partial<DockWindow>): DockWindow[] =>
  windows.map((w) => (w.key === key ? { ...w, ...patch } : w));

export const closeWindow = (windows: DockWindow[], key: string): DockWindow[] => windows.filter((w) => w.key !== key);

/** The full-page composer used on small screens. */
export function composeHref(request: ComposeRequest): string {
  const params = new URLSearchParams();
  if (request.draftId) params.set("bozza", request.draftId);
  else {
    params.set("tipo", request.kind);
    if (request.accountId) params.set("casella", request.accountId);
    if (request.replyToMessageId) params.set("messaggio", request.replyToMessageId);
  }
  return `/posta/scrivi?${params}`;
}
