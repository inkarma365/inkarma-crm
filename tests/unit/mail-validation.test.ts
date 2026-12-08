import { describe, expect, it } from "vitest";
import {
  draftCreateSchema,
  draftGenerateSchema,
  draftUpdateSchema,
  kbDocSchema,
  ruleSchema,
  skillSchema,
} from "@/domain/mail/validation";
import { isAiConfigured } from "@/server/ai/openrouter";

const firstMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues[0]?.message ?? "";

describe("rule schema", () => {
  const base = { name: "Newsletter", conditions: { fromDomain: "example.com", subjectContains: " " }, actions: { moveTo: "trash" } };

  it("drops blank conditions and requires one condition and one action", () => {
    expect(ruleSchema.parse(base).conditions).toEqual({ fromDomain: "example.com" });
    expect(firstMessage(ruleSchema.safeParse({ ...base, conditions: { fromContains: "" } }))).toBe("Aggiungi almeno una condizione");
    expect(firstMessage(ruleSchema.safeParse({ ...base, actions: {} }))).toBe("Scegli almeno un'azione");
  });

  it("a precise folder needs a mailbox", () => {
    expect(ruleSchema.safeParse({ ...base, actions: { moveTo: "folder-id" } }).success).toBe(false);
    expect(ruleSchema.safeParse({ ...base, accountId: "a1", actions: { moveTo: "folder-id" } }).success).toBe(true);
    expect(ruleSchema.safeParse({ ...base, actions: { moveTo: "altro" } }).success).toBe(false);
  });
});

describe("knowledge base and skill schemas", () => {
  it("limits the document", () => {
    expect(kbDocSchema.parse({ title: "Listino", content: "# Prezzi" })).toMatchObject({ scope: "globale", enabled: true, accountIds: [] });
    expect(kbDocSchema.safeParse({ title: "x", content: "a".repeat(200_001) }).success).toBe(false);
  });

  it("accepts text files only, without path tricks, within 512 KB", () => {
    const skill = { name: "preventivi", description: "Quando chiedono un prezzo", body: "Istruzioni" };
    expect(skillSchema.parse({ ...skill, files: [{ path: "ref/listino.md", content: "x" }] }).files).toHaveLength(1);
    for (const path of ["../x.md", "/etc/x.md", "a/../b.md", "a\\b.md", "x.exe", "./x.md"]) {
      expect(skillSchema.safeParse({ ...skill, files: [{ path, content: "" }] }).success, path).toBe(false);
    }
    const big = [{ path: "a.txt", content: "è".repeat(300_000) }];
    expect(firstMessage(skillSchema.safeParse({ ...skill, files: big }))).toMatch(/512 KB/);
    for (const name of ["Preventivi", "a b", "-a", "a".repeat(65)]) expect(skillSchema.safeParse({ ...skill, name }).success, name).toBe(false);
  });
});

describe("draft schemas", () => {
  it("normalizes recipients and keeps the subject on one line", () => {
    const draft = draftCreateSchema.parse({
      accountId: "a1",
      kind: "nuova",
      to: [{ name: "Anna\r\nBcc: x", address: " Anna@Example.com " }],
      subject: "Ciao\r\nBcc: x@example.com",
    });
    expect(draft.to).toEqual([{ name: "Anna Bcc: x", address: "anna@example.com" }]);
    expect(draft.subject).toBe("Ciao Bcc: x@example.com");
    expect(draftCreateSchema.safeParse({ accountId: "a1", kind: "nuova", to: [{ address: "no" }] }).success).toBe(false);
    expect(draftCreateSchema.safeParse({ accountId: "a1", kind: "nuova", body: "è".repeat(60_000) }).success).toBe(false);
  });

  it("an update carries the version and only what changed", () => {
    expect(draftUpdateSchema.parse({ version: 2, body: "x" })).toEqual({ version: 2, body: "x" });
    expect(draftUpdateSchema.safeParse({ body: "x" }).success).toBe(false);
    expect(draftUpdateSchema.safeParse({ version: 1, status: "programmata" }).success).toBe(false);
  });

  it("a generation needs something to work on", () => {
    expect(draftGenerateSchema.parse({ messageId: "m1", kind: "risposta" })).toMatchObject({ tone: "casella", instructions: "", revise: false });
    expect(draftGenerateSchema.safeParse({ kind: "risposta" }).success).toBe(false);
    expect(draftGenerateSchema.safeParse({ kind: "nuova", accountId: "a1" }).success).toBe(true);
    expect(draftGenerateSchema.safeParse({ kind: "risposta", messageId: "m1", revise: true }).success).toBe(false);
  });
});

describe("assistant switch", () => {
  it("is on with a key or the fake", () => {
    expect(isAiConfigured({})).toBe(false);
    expect(isAiConfigured({ OPENROUTER_API_KEY: " " })).toBe(false);
    expect(isAiConfigured({ OPENROUTER_API_KEY: "k" })).toBe(true);
    expect(isAiConfigured({ OPENROUTER_TRANSPORT: "fake" })).toBe(true);
  });
});
