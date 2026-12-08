import { isDraftEmpty, parseDraft, serializeDraft, type IntakeDraft, type StoredDraft } from "@/domain/intake";

/**
 * Intake drafts in localStorage, without ever losing work in either direction.
 *
 * - `key` (`intake-draft-<userId>`) holds the draft being worked on.
 * - When the form opens with a draft already stored, that draft is offered ("Riprendi bozza").
 *   While the offer is on screen the new work is autosaved to `key:new`, so neither draft
 *   overwrites the other and a reload or an evicted PWA loses nothing.
 * - "Riprendi" keeps the old draft in `key` and drops `key:new`; "Scarta" deletes the old draft
 *   and promotes `key:new` to `key`.
 * - After a successful save the key in use is cleared. An offered draft that was ignored is kept
 *   and offered once more, marked `ignoredOnce`; if a second intake is saved while ignoring it,
 *   it is dropped (the banner says so), so the offer cannot come back forever.
 */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const newWorkKey = (key: string) => `${key}:new`;

function readNonEmpty(s: DraftStorage, key: string): StoredDraft | null {
  const d = parseDraft(s.getItem(key));
  return d && !isDraftEmpty(d.draft) ? d : null;
}

/**
 * On opening the form: the stored draft to offer, and the work typed while it was on offer last
 * time (restored into the form). A lone `key:new` (its old draft gone) becomes the stored draft.
 */
export function openDrafts(s: DraftStorage, key: string): { offer: StoredDraft | null; work: IntakeDraft | null } {
  const old = readNonEmpty(s, key);
  const work = readNonEmpty(s, newWorkKey(key));
  if (!old && work) {
    s.setItem(key, s.getItem(newWorkKey(key))!);
    s.removeItem(newWorkKey(key));
    return { offer: work, work: null };
  }
  if (!work) s.removeItem(newWorkKey(key));
  return { offer: old, work: work?.draft ?? null };
}

/** Autosave: to `key`, or to `key:new` while an older draft is on offer. Empty drafts are removed. */
export function autosaveDraft(s: DraftStorage, key: string, draft: IntakeDraft, offerShown: boolean, now: Date): void {
  const k = offerShown ? newWorkKey(key) : key;
  if (isDraftEmpty(draft)) s.removeItem(k);
  else s.setItem(k, serializeDraft(draft, now));
}

/** "Riprendi bozza": the offered draft stays in `key`, the work typed meanwhile is dropped. */
export function resumeOffered(s: DraftStorage, key: string): void {
  s.removeItem(newWorkKey(key));
}

/** "Scarta": the offered draft is deleted and the work typed meanwhile takes its place. */
export function discardOffered(s: DraftStorage, key: string): void {
  const work = s.getItem(newWorkKey(key));
  s.removeItem(newWorkKey(key));
  if (work) s.setItem(key, work);
  else s.removeItem(key);
}

/**
 * After a successful save: clears the key that held this intake. With a draft still on offer,
 * that draft is kept and marked `ignoredOnce`, or dropped if it was already ignored once.
 */
export function afterSave(s: DraftStorage, key: string, offer: StoredDraft | null): void {
  if (!offer) {
    s.removeItem(key);
    return;
  }
  s.removeItem(newWorkKey(key));
  if (offer.ignoredOnce) s.removeItem(key);
  else s.setItem(key, serializeDraft(offer.draft, offer.savedAt, { ignoredOnce: true }));
}
