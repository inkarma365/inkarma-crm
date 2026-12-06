import { describe, expect, it } from "vitest";
import { formatJobCode } from "@/domain/codes";
import { PROJECT_TYPES, WORKSPACES, isProjectType, isWorkspace, projectTypeLabel, type Workspace } from "@/domain/catalog";
import { projectHref } from "@/domain/paths";
import { suggestedNext, isTerminal, phaseIndex, PROJECT_PHASES, STATUSES, STATUS_LABELS } from "@/domain/status";
import { toWhatsAppNumber, buildWhatsAppUrl } from "@/domain/phone";
import { renderTemplate } from "@/domain/templates";
import { encryptSecret, decryptSecret } from "@/domain/crypto";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("codes", () => {
  it("formats", () => {
    expect(formatJobCode("web", 2026, 1)).toBe("WEB-2026-0001");
    expect(formatJobCode("mkt", 2026, 12345)).toBe("MKT-2026-12345");
  });
});

describe("catalog", () => {
  it("has the two workspaces", () => {
    expect(WORKSPACES.web.prefix).toBe("WEB");
    expect(WORKSPACES.mkt.prefix).toBe("MKT");
    expect(WORKSPACES.web.label).toBe("Siti ed e-commerce");
    expect(WORKSPACES.mkt.label).toBe("Marketing e grafica");
    expect(isWorkspace("web")).toBe(true);
    expect(isWorkspace("rd")).toBe(false);
  });
  it("every project type has a key and a label, unique per workspace", () => {
    for (const ws of Object.keys(WORKSPACES) as Workspace[]) {
      const list = PROJECT_TYPES[ws];
      expect(list.length).toBeGreaterThanOrEqual(4);
      expect(new Set(list.map((t) => t.key)).size).toBe(list.length);
      for (const t of list) {
        expect(t.label.length).toBeGreaterThan(0);
        expect(isProjectType(ws, t.key)).toBe(true);
        expect(projectTypeLabel(ws, t.key)).toBe(t.label);
      }
    }
  });
  it("project types belong to their own workspace", () => {
    const web = PROJECT_TYPES.web[0].key;
    const mkt = PROJECT_TYPES.mkt[0].key;
    expect(isProjectType("web", mkt)).toBe(false);
    expect(isProjectType("mkt", web)).toBe(false);
    expect(isProjectType("web", "zzz")).toBe(false);
  });
  it("projectTypeLabel falls back to the key for an unknown type", () => {
    expect(projectTypeLabel("web", "zzz")).toBe("zzz");
  });
  it("projectHref", () => expect(projectHref("abc")).toBe("/progetti/abc"));
});

describe("status", () => {
  it("suggests the next status of the normal flow", () => {
    expect(suggestedNext("brief")).toBe("analisi");
    expect(suggestedNext("analisi")).toBe("proposta_inviata");
    expect(suggestedNext("proposta_inviata")).toBe("approvato");
    expect(suggestedNext("approvato")).toBe("in_sviluppo");
    expect(suggestedNext("rifiutato")).toBe("chiuso");
    expect(suggestedNext("in_sviluppo")).toBe("in_revisione");
    expect(suggestedNext("in_revisione")).toBe("online");
    expect(suggestedNext("online")).toBe("chiuso");
    expect(suggestedNext("chiuso")).toBeNull();
    expect(suggestedNext("annullato")).toBeNull();
  });
  it("terminal", () => {
    expect(isTerminal("chiuso")).toBe(true);
    expect(isTerminal("annullato")).toBe(true);
    expect(isTerminal("online")).toBe(false);
    expect(isTerminal("rifiutato")).toBe(false);
    expect(STATUSES).toHaveLength(10);
  });
  it("labels every status", () => {
    for (const s of STATUSES) expect(STATUS_LABELS[s.key]).toBe(s.label);
  });
  it("phaseIndex maps a status onto the six public phases", () => {
    expect(PROJECT_PHASES.map((p) => p.key)).toEqual([
      "brief",
      "analisi",
      "proposta_inviata",
      "in_sviluppo",
      "in_revisione",
      "online",
    ]);
    expect(phaseIndex("brief")).toBe(0);
    expect(phaseIndex("analisi")).toBe(1);
    expect(phaseIndex("proposta_inviata")).toBe(2);
    expect(phaseIndex("approvato")).toBe(2);
    expect(phaseIndex("in_sviluppo")).toBe(3);
    expect(phaseIndex("in_revisione")).toBe(4);
    expect(phaseIndex("online")).toBe(5);
    expect(phaseIndex("chiuso")).toBe(5);
    expect(phaseIndex("rifiutato")).toBe(-1);
    expect(phaseIndex("annullato")).toBe(-1);
  });
});

describe("phone", () => {
  it.each([
    ["347 123 4567", "393471234567"],
    ["+39 347-123.4567", "393471234567"],
    ["0039 3471234567", "393471234567"],
    ["0532 123456", "390532123456"],
    ["+41 79 123 45 67", "41791234567"],
    ["12", null],
    [null, null],
    ["abc", null],
    // already carrying 39 without "+": 39 + 9/10-digit national number (11-12 digits in all)
    ["39 347 123 4567", "393471234567"],
    ["393471234567", "393471234567"],
    ["39 347 123456", "39347123456"],
    ["39 0532 123456", "390532123456"],
    // 10-digit mobiles that merely start with 393 are national numbers, not prefixed
    ["3931234567", "393931234567"],
    ["393 123 4567", "393931234567"],
    // international forms, landline keeps its leading 0
    ["0039 0532 123456", "390532123456"],
    ["0039-347-123-4567", "393471234567"],
    ["+39 0532 123456", "390532123456"],
    ["+390532123456", "390532123456"],
    ["02 1234 5678", "390212345678"],
    ["06 123456", "3906123456"],
    // extension text is dropped, not appended
    ["0532 123456 int. 12", "390532123456"],
    ["0532 123456 interno 12", "390532123456"],
    ["0532/123456 Int 3", "390532123456"],
    ["+39 02 1234567 ext. 204", "39021234567"],
    ["int. 12", null],
    // fix round 1: a bare 39 followed by the landline's 0 is already prefixed, whatever the length
    ["39 06 12345", "390612345"],
    ["39 02 123456", "3902123456"], // first group exactly "39": a country code
    ["39-02-123456", "3902123456"],
    ["3902123456", "393902123456"], // 10 digits, no grouping: ambiguous, read as a 390 mobile
    ["39 0532 12345678", "39053212345678"],
    ["390612345", "390612345"],
    // ...but a 10-digit 390… is a national mobile (390 is a mobile prefix): it gets 39
    ["390 123 4567", "393901234567"],
    ["391 234 5678", "393912345678"],
    ["3912345678", "393912345678"],
    // more extension spellings
    ["0532 123456 x12", "390532123456"],
    ["0532 123456x12", "390532123456"],
    ["0532 123456 #12", "390532123456"],
    ["0532 123456 ext 12", "390532123456"],
    ["0532 123456 EXT. 12", "390532123456"],
  ])("%s", (raw, out) => expect(toWhatsAppNumber(raw)).toBe(out));
  it("buildWhatsAppUrl returns null for invalid input", () => {
    expect(buildWhatsAppUrl("12", "x")).toBeNull();
    expect(buildWhatsAppUrl(null, "x")).toBeNull();
    expect(buildWhatsAppUrl("interno 12", "x")).toBeNull();
    expect(buildWhatsAppUrl("39 347 123 4567", "x")).toBe("https://wa.me/393471234567?text=x");
  });
  it("builds url", () =>
    expect(buildWhatsAppUrl("3471234567", "Ciao è online")).toBe(
      "https://wa.me/393471234567?text=Ciao%20%C3%A8%20online",
    ));
});

describe("templates", () => {
  it("renders", () =>
    expect(renderTemplate("Ciao {{cliente}} {{x}}", { cliente: "Anna" })).toBe("Ciao Anna "));
});

describe("crypto", () => {
  it("roundtrips", () => expect(decryptSecret(encryptSecret("pässword", KEY), KEY)).toBe("pässword"));
  it("random iv", () => expect(encryptSecret("a", KEY)).not.toBe(encryptSecret("a", KEY)));
  it("tamper throws", () => {
    const t = encryptSecret("segreto", KEY).split(".");
    t[3] = (t[3][0] === "A" ? "B" : "A") + t[3].slice(1);
    expect(() => decryptSecret(t.join("."), KEY)).toThrow();
  });
  it("rejects malformed/unknown/bad key", () => {
    expect(() => decryptSecret("v2.a.b.c", KEY)).toThrow();
    expect(() => decryptSecret("junk", KEY)).toThrow();
    expect(() => encryptSecret("a", "AAAA")).toThrow(/32/);
  });
});
