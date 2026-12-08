import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { approveDraft, cancelSend, createDraft, discardDraft } from "@/server/mail/drafts";
import { draftUploadsDir, uploadPath } from "@/server/mail/send/files";
import { MAX_ATTACHMENTS, removeDraftAttachment, sanitizeFilename, saveUpload, sniffMime } from "@/server/mail/uploads";
import { updateSettings } from "@/server/settings";
import { draftRow, NOW, operator, outsider, setup, tempDataDir } from "./mail-drafts-kit";

const dataDir = tempDataDir();

function ready() {
  const kit = setup();
  const draft = createDraft(kit.db, operator, {
    accountId: kit.info,
    kind: "nuova",
    to: [{ name: "", address: "a@cliente.example" }],
    body: "ciao",
  });
  return { ...kit, draft };
}

const file = (name: string, content = "x") => ({ name, data: Buffer.from(content) });

describe("file names and types", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\x\\offerta.pdf", "offerta.pdf"],
    ["..", "allegato"],
    [".env", "env"],
    ["", "allegato"],
    ["a\r\nb\u0000.txt", "ab.txt"],
    [`gpj.${String.fromCharCode(0x202e)}exe.jpg`, "gpj.exe.jpg"],
    ['rapporto "finale" <v2>?.docx', "rapporto finale v2.docx"],
  ])("cleans %j", (name, clean) => {
    expect(sanitizeFilename(name)).toBe(clean);
  });

  it("keeps the extension of a very long name", () => {
    const name = sanitizeFilename(`${"a".repeat(300)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".pdf")).toBe(true);
  });

  it("reads the type from the bytes before the name", () => {
    expect(sniffMime(Buffer.from("%PDF-1.7"), "foto.jpg")).toBe("application/pdf");
    expect(sniffMime(Buffer.from("ciao"), "a.CSV")).toBe("text/csv");
    expect(sniffMime(Buffer.from("ciao"), "a.constructor")).toBe("application/octet-stream");
    expect(sniffMime(Buffer.from("ciao"), "mail.eml")).toBe("application/octet-stream");
  });
});

describe("uploads", () => {
  it("stores the file under a generated name and never returns the path", async () => {
    const { db, draft } = ready();
    const saved = await saveUpload(db, operator, draft.id, file("../../fuori.txt", "dati"));
    expect(saved.attachment).toMatchObject({ filename: "fuori.txt", size: 4, mime: "text/plain", source: "upload" });
    expect(saved.attachment).not.toHaveProperty("path");
    expect(saved.version).toBe(draft.version + 1);
    const stored = uploadPath(draft.id, saved.attachment.id);
    expect(stored.startsWith(path.join(dataDir(), "mail-uploads", draft.id))).toBe(true);
    expect(readFileSync(stored, "utf8")).toBe("dati");
  });

  it("refuses ids that could leave the folder", () => {
    expect(() => uploadPath("..", "a")).toThrow();
    expect(() => uploadPath("a", "../b")).toThrow();
    expect(() => draftUploadsDir("a/b")).toThrow();
  });

  it("enforces the total size and the number of files", async () => {
    const { db, draft } = ready();
    updateSettings(db, { mail: { maxAttachmentsMb: 1 } });
    await expect(saveUpload(db, operator, draft.id, file("vuoto.txt", ""))).rejects.toThrow("vuoto");
    await saveUpload(db, operator, draft.id, { name: "a.bin", data: Buffer.alloc(700 * 1024) });
    await expect(saveUpload(db, operator, draft.id, { name: "b.bin", data: Buffer.alloc(400 * 1024) })).rejects.toThrow(
      "limite di 1 MB",
    );
    for (let i = 1; i < MAX_ATTACHMENTS; i++) await saveUpload(db, operator, draft.id, file(`${i}.txt`));
    await expect(saveUpload(db, operator, draft.id, file("troppi.txt"))).rejects.toThrow("Al massimo 30");
    expect(draftRow(db, draft.id).attachments).toHaveLength(MAX_ATTACHMENTS);
  });

  it("drops the approval and cannot touch a scheduled draft", async () => {
    const { db, draft } = ready();
    const approved = approveDraft(db, operator, draft.id, draft.version, { now: NOW });
    await expect(saveUpload(db, operator, draft.id, file("a.txt"))).rejects.toThrow("annullalo prima");
    cancelSend(db, operator, draft.id, { now: NOW });
    await saveUpload(db, operator, draft.id, file("a.txt"));
    const row = draftRow(db, draft.id);
    expect(row).toMatchObject({ status: "bozza", approvedById: null, sendAt: null });
    expect(row.version).toBeGreaterThan(approved.version);
  });

  it("removes one, and all of them with a discarded draft", async () => {
    const { db, draft } = ready();
    const first = await saveUpload(db, operator, draft.id, file("a.txt"));
    const second = await saveUpload(db, operator, draft.id, file("b.txt"));
    const state = await removeDraftAttachment(db, operator, draft.id, first.attachment.id);
    expect(state.attachments.map((a) => a.filename)).toEqual(["b.txt"]);
    expect(existsSync(uploadPath(draft.id, first.attachment.id))).toBe(false);
    expect(existsSync(uploadPath(draft.id, second.attachment.id))).toBe(true);
    await expect(removeDraftAttachment(db, operator, draft.id, first.attachment.id)).rejects.toThrow("Allegato non trovato");
    await discardDraft(db, operator, draft.id);
    expect(existsSync(draftUploadsDir(draft.id))).toBe(false);
  });

  it("is limited to who can use the mailbox", async () => {
    const { db, draft } = ready();
    await expect(saveUpload(db, outsider, draft.id, file("a.txt"))).rejects.toThrow("Bozza non trovata");
    await expect(removeDraftAttachment(db, outsider, draft.id, "x")).rejects.toThrow("Bozza non trovata");
  });
});
