import { describe, expect, it } from "vitest";
import {
  afterSave,
  autosaveDraft,
  discardOffered,
  newWorkKey,
  openDrafts,
  resumeOffered,
  type DraftStorage,
} from "@/components/intake/draft-store";
import { emptyDraft, parseDraft, serializeDraft, type IntakeDraft } from "@/domain/intake";

const KEY = "intake-draft-web:u1";
const NEW = newWorkKey(KEY);
const AT = new Date("2026-12-02T09:00:00Z");

function memory(): DraftStorage & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}
const draft = (description: string): IntakeDraft => ({ ...emptyDraft("web"), description });
const descOf = (s: DraftStorage, k: string) => parseDraft(s.getItem(k), "web")?.draft.description ?? null;

/** Old draft stored, form opened again: the old draft is on offer. */
function withOffer() {
  const s = memory();
  s.setItem(KEY, serializeDraft(draft("Bozza vecchia"), AT));
  const { offer, work } = openDrafts(s, KEY, "web");
  expect(offer?.draft.description).toBe("Bozza vecchia");
  expect(work).toBeNull();
  return { s, offer: offer! };
}

describe("intake draft storage (I1)", () => {
  it("while the offer is shown, new work is autosaved to key:new and the old draft is untouched", () => {
    const { s } = withOffer();
    autosaveDraft(s, KEY, draft("Lavoro nuovo"), true, AT);
    expect(descOf(s, KEY)).toBe("Bozza vecchia");
    expect(descOf(s, NEW)).toBe("Lavoro nuovo");
  });

  it("a reload restores the new work and still offers the old draft", () => {
    const { s } = withOffer();
    autosaveDraft(s, KEY, draft("Lavoro nuovo"), true, AT);
    const again = openDrafts(s, KEY, "web");
    expect(again.offer?.draft.description).toBe("Bozza vecchia");
    expect(again.work?.description).toBe("Lavoro nuovo");
  });

  it("Riprendi keeps the old draft and drops key:new", () => {
    const { s } = withOffer();
    autosaveDraft(s, KEY, draft("Lavoro nuovo"), true, AT);
    resumeOffered(s, KEY);
    expect(descOf(s, KEY)).toBe("Bozza vecchia");
    expect(s.getItem(NEW)).toBeNull();
  });

  it("Scarta deletes the old draft and promotes key:new", () => {
    const { s } = withOffer();
    autosaveDraft(s, KEY, draft("Lavoro nuovo"), true, AT);
    discardOffered(s, KEY);
    expect(descOf(s, KEY)).toBe("Lavoro nuovo");
    expect(s.getItem(NEW)).toBeNull();
    // nothing typed yet: Scarta just deletes
    const t = withOffer().s;
    discardOffered(t, KEY);
    expect(t.getItem(KEY)).toBeNull();
  });

  it("once no draft is on offer, autosave writes the main key", () => {
    const s = memory();
    autosaveDraft(s, KEY, draft("Unico lavoro"), false, AT);
    expect(descOf(s, KEY)).toBe("Unico lavoro");
    expect(s.getItem(NEW)).toBeNull();
    autosaveDraft(s, KEY, emptyDraft("web"), false, AT);
    expect(s.getItem(KEY)).toBeNull();
  });

  it("save without an offer clears the main key", () => {
    const s = memory();
    autosaveDraft(s, KEY, draft("Salvata"), false, AT);
    afterSave(s, KEY, null);
    expect(s.m.size).toBe(0);
  });

  it("save while ignoring the offer: key:new cleared, the old draft offered once more, then dropped", () => {
    const { s, offer } = withOffer();
    autosaveDraft(s, KEY, draft("Progetto salvato"), true, AT);
    afterSave(s, KEY, offer);
    expect(s.getItem(NEW)).toBeNull();
    const next = openDrafts(s, KEY, "web");
    expect(next.offer?.draft.description).toBe("Bozza vecchia");
    expect(next.offer?.ignoredOnce).toBe(true);
    expect(next.offer?.draft.intakeId).toBe(offer.draft.intakeId);
    // ignored a second time: gone
    afterSave(s, KEY, next.offer);
    expect(s.m.size).toBe(0);
    expect(openDrafts(s, KEY, "web").offer).toBeNull();
  });

  it("a lone key:new (its old draft gone) becomes the stored draft on the next open", () => {
    const s = memory();
    s.setItem(NEW, serializeDraft(draft("Rimasta sola"), AT));
    const { offer, work } = openDrafts(s, KEY, "web");
    expect(offer?.draft.description).toBe("Rimasta sola");
    expect(work).toBeNull();
    expect(descOf(s, KEY)).toBe("Rimasta sola");
    expect(s.getItem(NEW)).toBeNull();
  });

  it("empty or corrupt drafts are never offered or restored", () => {
    const s = memory();
    s.setItem(KEY, serializeDraft(emptyDraft("web"), AT));
    s.setItem(NEW, "{nope");
    expect(openDrafts(s, KEY, "web")).toEqual({ offer: null, work: null });
    expect(s.getItem(NEW)).toBeNull();
  });
});
