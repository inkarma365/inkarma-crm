/** The approval desk's queue and keys. Pure. */

/** What to show after `id` leaves the queue: the one that followed it, else the one before. */
export function nextAfterRemoval(ids: string[], id: string): string | null {
  const at = ids.indexOf(id);
  if (at < 0) return ids[0] ?? null;
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/** `j` and `k`: stop at the ends. */
export function step(ids: string[], current: string | null, direction: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = current ? ids.indexOf(current) : -1;
  if (at < 0) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, at + direction))];
}

export type DeskCommand = "next" | "previous" | "edit" | "rewrite" | "discard" | "approve";

export type DeskKey = {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  /** The focus is in a field. */
  typing: boolean;
  /** A dialog or a menu is open. */
  overlay: boolean;
};

const KEYS: Record<string, DeskCommand> = { j: "next", k: "previous", e: "edit", r: "rewrite", Delete: "discard" };

export function deskCommand(e: DeskKey): DeskCommand | null {
  if (e.overlay) return null;
  if (e.key === "Enter") return e.ctrlKey || e.metaKey ? "approve" : null;
  if (e.typing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  return Object.hasOwn(KEYS, e.key) ? KEYS[e.key] : null;
}

/**
 * The queue after reading the server again: its order, plus the drafts in `keep` that it no longer
 * lists (the one on screen, and those back from «Annulla», which are plain drafts again).
 */
export function mergeQueue<T extends { id: string }>(current: T[], incoming: T[], keep: ReadonlySet<string>): T[] {
  const present = new Set(incoming.map((d) => d.id));
  const result = [...incoming];
  current.forEach((draft, index) => {
    if (!present.has(draft.id) && keep.has(draft.id)) result.splice(Math.min(index, result.length), 0, draft);
  });
  return result;
}
