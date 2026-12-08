/** Which drafts are open in the composer windows, so that no draft has two editors at once. */
const windows = new Map<string, string>();
const listeners = new Set<() => void>();

export function setDockDraft(windowKey: string, draftId: string | null): void {
  if ((windows.get(windowKey) ?? null) === draftId) return;
  if (draftId) windows.set(windowKey, draftId);
  else windows.delete(windowKey);
  listeners.forEach((l) => l());
}

export function subscribeDock(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const isInDock = (draftId: string): boolean => [...windows.values()].includes(draftId);
