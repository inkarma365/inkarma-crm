import { describe, expect, it } from "vitest";
import { addRecipients, defaultTitle, draftToValues, isEmail, MAX_RECIPIENTS, newDraft, splitEmails, validateDraft } from "@/components/files/share-draft";

const now = new Date("2026-12-06T12:00:00Z");

describe("recipients", () => {
  it("recognizes an email", () => {
    expect(isEmail("mario@esempio.it")).toBe(true);
    expect(isEmail("mario.rossi+x@sub.esempio.it")).toBe(true);
    for (const bad of ["", "mario", "mario@", "@esempio.it", "mario@esempio", "ma rio@esempio.it", "a@b.c", `${"a".repeat(250)}@x.it`]) expect(isEmail(bad), bad).toBe(false);
  });
  it("splits on commas, semicolons, spaces and new lines, lowercasing", () => {
    expect(splitEmails("A@x.it, b@y.it;c@z.it\nD@w.it   e@v.it")).toEqual(["a@x.it", "b@y.it", "c@z.it", "d@w.it", "e@v.it"]);
    expect(splitEmails("  ,; ")).toEqual([]);
  });
  it("adds without duplicates and reports the invalid pieces", () => {
    expect(addRecipients(["a@x.it"], "A@x.it, b@y.it, nonvalida, c@z")).toEqual({ list: ["a@x.it", "b@y.it"], invalid: ["nonvalida", "c@z"] });
    const list = ["a@x.it"];
    addRecipients(list, "b@y.it");
    expect(list).toEqual(["a@x.it"]); // the input list is not mutated
  });
});

describe("validateDraft", () => {
  const ok = () => ({ ...newDraft({ title: "Contratto", transfer: false }) });
  it("accepts a fresh draft", () => {
    expect(validateDraft(ok(), now)).toEqual({});
  });
  it("asks for a title, not too long", () => {
    expect(validateDraft({ ...ok(), title: "   " }, now).title).toBe("Scrivi un titolo");
    expect(validateDraft({ ...ok(), title: "x".repeat(201) }, now).title).toMatch(/troppo lungo/);
  });
  it("checks the expiry", () => {
    expect(validateDraft({ ...ok(), expiry: { preset: "data", date: "2026-12-01" } }, now).expiry).toMatch(/futura/);
    expect(validateDraft({ ...ok(), expiry: { preset: "mai" } }, now)).toEqual({});
  });
  it("checks the password length (empty is fine)", () => {
    expect(validateDraft({ ...ok(), password: "12345" }, now).password).toMatch(/almeno 6/);
    expect(validateDraft({ ...ok(), password: "123456" }, now)).toEqual({});
    expect(validateDraft({ ...ok(), password: "x".repeat(129) }, now).password).toMatch(/128/);
  });
  it("counts the address still in the box, and refuses a wrong one", () => {
    expect(validateDraft({ ...ok(), recipientInput: "mario@" }, now).recipients).toBe("«mario@» non è un indirizzo email valido");
    const many = Array.from({ length: MAX_RECIPIENTS }, (_, i) => `u${i}@x.it`);
    expect(validateDraft({ ...ok(), recipients: many }, now)).toEqual({});
    expect(validateDraft({ ...ok(), recipients: many, recipientInput: "uno@x.it" }, now).recipients).toMatch(/massimo 20/);
    expect(validateDraft({ ...ok(), recipients: many, recipientInput: many[0] }, now)).toEqual({}); // a duplicate does not count
  });
});

describe("draftToValues", () => {
  it("builds the action payload, trimming and including the pending address", () => {
    const d = { ...newDraft({ title: "  Preventivo  ", transfer: false }), message: "  Ciao  ", recipients: ["a@x.it"], recipientInput: "B@x.it", password: "segreto", customer: { id: "c1", name: "Rossi" } as never };
    expect(draftToValues(d)).toEqual({
      title: "Preventivo",
      message: "Ciao",
      expiry: { preset: "7g" },
      password: "segreto",
      recipients: ["a@x.it", "b@x.it"],
      customerId: "c1",
      notifyOnDownload: true,
      deleteFilesOnExpiry: false,
    });
  });
  it("deletes the files on expiry by default for a transfer, but never without an expiry", () => {
    const t = newDraft({ title: "T", transfer: true });
    expect(t.deleteFilesOnExpiry).toBe(true);
    expect(draftToValues(t).deleteFilesOnExpiry).toBe(true);
    expect(draftToValues({ ...t, expiry: { preset: "mai" } }).deleteFilesOnExpiry).toBe(false);
    expect(newDraft({ title: "T", transfer: false }).deleteFilesOnExpiry).toBe(false);
    expect(draftToValues(newDraft({ title: "T", transfer: false })).customerId).toBeNull();
  });
});

describe("defaultTitle", () => {
  it("uses the name without extension, or the count", () => {
    expect(defaultTitle([])).toBe("");
    expect(defaultTitle(["Contratto.pdf"])).toBe("Contratto");
    expect(defaultTitle(["archivio.tar.gz"])).toBe("archivio.tar");
    expect(defaultTitle([".env"])).toBe(".env");
    expect(defaultTitle(["senza-estensione"])).toBe("senza-estensione");
    expect(defaultTitle(["a.txt", "b.txt", "c.txt"])).toBe("3 file");
  });
});
