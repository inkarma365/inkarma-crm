import { strToU8, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
import { createKbDoc, deleteKbDoc, kbForAccount, listKbDocs, reorderKbDocs, setAccountKbDocs } from "@/server/ai/kb";
import { parseFrontmatter, previewSkillImport, saveSkillImport, SKILL_TEXT_MAX_BYTES } from "@/server/ai/skill-import";
import { createSkill, listSkills, setAccountSkills, setSkillEnabled, skillsForAccount, updateSkill } from "@/server/ai/skills";
import { admin, NOW, operator, setup } from "./mail-drafts-kit";

const SKILL_MD = `---
name: preventivi
description: >
  Quando il cliente chiede
  un preventivo.
license: example
---
# Preventivi

Chiedi sempre il budget.
`;

const zip = (files: Record<string, string>, extra: Zippable = {}) =>
  zipSync({ ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), ...extra });

describe("skill import", () => {
  it("reads a single SKILL.md with a folded description", () => {
    expect(previewSkillImport(strToU8(SKILL_MD))).toEqual({
      name: "preventivi",
      title: "Preventivi",
      description: "Quando il cliente chiede un preventivo.",
      body: "# Preventivi\n\nChiedi sempre il budget.",
      files: [],
      warnings: [],
    });
  });

  it("reads literal blocks, quoted and continued values", () => {
    expect(parseFrontmatter('---\nname: "a-b"\ndescription: |\n  una\n  due\ntitle: Primo\n  secondo\n---\ncorpo')).toEqual({
      fields: { name: "a-b", description: "una\ndue", title: "Primo secondo" },
      body: "corpo",
    });
    expect(parseFrontmatter("senza intestazione")).toBeNull();
  });

  it("unpacks the text files of a zipped folder and says what it left out", () => {
    const out = previewSkillImport(
      zip({
        "preventivi/SKILL.md": SKILL_MD,
        "preventivi/riferimenti/listino.csv": "voce;prezzo",
        "preventivi/script.py": "print()",
        "__MACOSX/preventivi/._SKILL.md": "x",
      }),
    );
    expect(out.files).toEqual([{ path: "riferimenti/listino.csv", content: "voce;prezzo" }]);
    expect(out.warnings).toEqual([expect.stringContaining("script.py")]);
  });

  it.each([
    ["traversal", zip({ "SKILL.md": SKILL_MD, "../fuori.md": "x" }), /percorsi non ammessi/],
    ["absolute path", zip({ "SKILL.md": SKILL_MD, "/etc/x.md": "x" }), /percorsi non ammessi/],
    ["symlink", zip({ "SKILL.md": SKILL_MD }, { "link.md": [strToU8("/etc/passwd"), { os: 3, attrs: 0o120777 << 16 }] }), /collegamenti simbolici/],
    ["too many files", zip({ "SKILL.md": SKILL_MD, ...Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`f${i}.md`, "x"])) }), /Troppi file/],
    ["too much text", zip({ "SKILL.md": SKILL_MD, "grande.txt": "a".repeat(SKILL_TEXT_MAX_BYTES) }), /512 KB/],
    ["too big", zipSync({ "SKILL.md": strToU8(SKILL_MD), "x.bin": new Uint8Array(3 * 1024 * 1024) }, { level: 0 }), /2 MB/],
    ["no SKILL.md", zip({ "a/b.md": "x", "c.md": "x" }), /non c'è SKILL\.md/],
    ["no frontmatter", strToU8("# Solo testo"), /intestazione/],
    ["no name", strToU8("---\ndescription: x\n---\ny"), /manca «name»/],
    ["no description", strToU8("---\nname: x\n---\ny"), /manca «description»/],
    ["not a zip", new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), /danneggiato/],
  ])("refuses: %s", (_label, data, message) => {
    expect(() => previewSkillImport(data)).toThrow(message);
  });

  it("saves a new version over the skill with the same name, keeping its mailboxes", () => {
    const { db, info } = setup();
    const preview = previewSkillImport(strToU8(SKILL_MD));
    const first = saveSkillImport(db, admin, preview, NOW);
    setAccountSkills(db, admin, info, [{ skillId: first.id, mode: "sempre" }]);
    setSkillEnabled(db, admin, first.id, false);
    const second = saveSkillImport(db, admin, { ...preview, body: "Nuovo" }, NOW);
    expect(second).toMatchObject({ id: first.id, version: 2, source: "caricata", enabled: false, body: "Nuovo" });
    expect(second.accounts).toEqual([{ accountId: info, mode: "sempre" }]);
    expect(() => saveSkillImport(db, operator, preview)).toThrow();
  });
});

describe("skills and knowledge base", () => {
  it("gives a mailbox only its enabled skills", () => {
    const { db, info, support } = setup();
    const a = createSkill(db, admin, { name: "a", description: "d", body: "b" });
    const b = createSkill(db, admin, { name: "b", description: "d", body: "b" });
    setAccountSkills(db, admin, info, [
      { skillId: a.id, mode: "sempre" },
      { skillId: b.id, mode: "su_richiesta" },
    ]);
    expect(skillsForAccount(db, info).always.map((s) => s.name)).toEqual(["a"]);
    expect(skillsForAccount(db, info).onDemand.map((s) => s.name)).toEqual(["b"]);
    expect(skillsForAccount(db, support)).toEqual({ always: [], onDemand: [] });
    setSkillEnabled(db, admin, b.id, false);
    expect(skillsForAccount(db, info).onDemand).toEqual([]);
    expect(updateSkill(db, admin, a.id, { name: "a", description: "d", body: "c" }).version).toBe(2);
    expect(() => createSkill(db, admin, { name: "a", description: "d", body: "b" })).toThrow(/Esiste già/);
    expect(() => listSkills(db, operator)).toThrow();
  });

  it("keeps mailbox documents with their mailboxes, in the chosen order", () => {
    const { db, info, support } = setup();
    const general = createKbDoc(db, admin, { title: "Generale", content: "g" }, NOW);
    const scoped = createKbDoc(db, admin, { title: "Solo info", content: "s", scope: "caselle", accountIds: [info] }, NOW);
    const titles = (id: string) => kbForAccount(db, id).docs.map((d) => d.title);
    expect(titles(info)).toEqual(["Generale", "Solo info"]);
    expect(titles(support)).toEqual(["Generale"]);
    reorderKbDocs(db, admin, [scoped.id, general.id]);
    expect(titles(info)).toEqual(["Solo info", "Generale"]);
    setAccountKbDocs(db, admin, support, [scoped.id]);
    expect(titles(support)).toEqual(["Solo info", "Generale"]);
    expect(kbForAccount(db, info).tokens).toBeGreaterThan(0);
    deleteKbDoc(db, admin, scoped.id);
    expect(titles(info)).toEqual(["Generale"]);
    expect(() => listKbDocs(db, operator)).toThrow();
    expect(() => createKbDoc(db, operator, { title: "x", content: "y" })).toThrow();
  });
});
