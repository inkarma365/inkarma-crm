import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { customerDocument } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import {
  cleanFileName,
  deleteCustomerDocument,
  DOCUMENT_MAX_BYTES,
  listCustomerDocuments,
  readCustomerDocument,
  saveCustomerDocument,
  updateCustomerDocument,
} from "@/server/customer-documents";
import { createTestDb } from "../helpers/db";

/** Minimal zip with stored entries (a central directory is all the checks read). */
function zip(entries: [string, string][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const n = Buffer.from(name);
    const data = Buffer.from(content);
    const crc = crc32(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(20, 4);
    l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(data.length, 18);
    l.writeUInt32LE(data.length, 22);
    l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    locals.push(l, n, data);
    centrals.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const PDF = Buffer.from("%PDF-1.4\n%%EOF");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
const DOCX = zip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", "<w/>"]]);
const XLSX = zip([["[Content_Types].xml", "<Types/>"], ["xl/workbook.xml", "<w/>"]]);
const PPTX = zip([["[Content_Types].xml", "<Types/>"], ["ppt/presentation.xml", "<p/>"]]);
const ODT = zip([["mimetype", "application/vnd.oasis.opendocument.text"], ["content.xml", "<c/>"]]);
const ODS = zip([["mimetype", "application/vnd.oasis.opendocument.spreadsheet"], ["content.xml", "<c/>"]]);

let dir: string;
let db: Db;
let customerId: string;
const prev = process.env.DATA_DIR;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "crm-docs-"));
  process.env.DATA_DIR = dir;
});
afterAll(() => {
  if (prev === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = prev;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  db = createTestDb();
  customerId = createCustomer(db, { name: "Mario Rossi", phone: "3331234567" }).id;
});

const save = (buffer: Buffer, name: string, extra: Record<string, unknown> = {}) =>
  saveCustomerDocument(db, { customerId, file: { buffer, name, mime: "application/octet-stream" }, category: "altro", title: "Doc", ...extra }, "u1");

describe("accepted formats", () => {
  const cases: [string, Buffer, string][] = [
    ["a.pdf", PDF, "application/pdf"],
    ["a.jpg", JPG, "image/jpeg"],
    ["a.JPEG", JPG, "image/jpeg"],
    ["a.png", PNG, "image/png"],
    ["a.webp", WEBP, "image/webp"],
    ["a.docx", DOCX, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["a.xlsx", XLSX, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["a.pptx", PPTX, "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["a.odt", ODT, "application/vnd.oasis.opendocument.text"],
    ["a.ods", ODS, "application/vnd.oasis.opendocument.spreadsheet"],
    ["a.txt", Buffer.from("ciao è tutto"), "text/plain; charset=utf-8"],
    ["a.csv", Buffer.from("a;b\n1;2\n"), "text/csv; charset=utf-8"],
  ];
  it.each(cases)("%s", (name, buf, mime) => {
    const d = save(buf, name);
    expect(d.mime).toBe(mime); // the verified mime, not the browser's
    expect(d.path).toMatch(new RegExp(`^customers/${customerId}/[0-9a-f-]{36}\\.[a-z]+$`));
    expect(readFileSync(readCustomerDocument(db, d.id)!.absPath).equals(buf)).toBe(true);
  });
});

describe("refused files", () => {
  it("a zip passed off as DOCX/XLSX/ODT", () => {
    const plain = zip([["readme.txt", "x"]]);
    for (const n of ["a.docx", "a.xlsx", "a.odt", "a.pptx"]) expect(() => save(plain, n)).toThrow(/Formato non supportato/);
    expect(() => save(zip([["[Content_Types].xml", "<Types/>"]]), "a.docx")).toThrow(/Formato non supportato/);
    expect(() => save(zip([["mimetype", "text/plain"]]), "a.odt")).toThrow(/Formato non supportato/);
  });
  it("content that does not match the extension", () => {
    expect(() => save(PDF, "a.docx")).toThrow(/non corrisponde/);
    expect(() => save(DOCX, "a.xlsx")).toThrow(/non corrisponde/);
    expect(() => save(ODS, "a.odt")).toThrow(/non corrisponde/);
    expect(() => save(PNG, "a.jpg")).toThrow(/non corrisponde/);
  });
  it("text with a NUL byte or invalid UTF-8, unknown or missing extension, empty", () => {
    expect(() => save(Buffer.from("ab\0cd"), "a.txt")).toThrow(/Formato non supportato/);
    expect(() => save(Buffer.from([0xc3, 0x28]), "a.csv")).toThrow(/Formato non supportato/);
    expect(() => save(Buffer.from("plain"), "a.pdf")).toThrow(/Formato non supportato/);
    expect(() => save(PDF, "a.exe")).toThrow(/Formato non supportato/);
    expect(() => save(PDF, "noext")).toThrow(/Formato non supportato/);
    expect(() => save(Buffer.alloc(0), "a.pdf")).toThrow(/vuoto/);
  });
  it("over 15 MB", () => {
    const big = Buffer.concat([PDF, Buffer.alloc(DOCUMENT_MAX_BYTES)]);
    expect(() => save(big, "a.pdf")).toThrow("File troppo grande: massimo 15 MB");
    expect(listCustomerDocuments(db, customerId)).toHaveLength(0);
  });
  it("unknown customer leaves no file behind", () => {
    expect(() => saveCustomerDocument(db, { customerId: "nope", file: { buffer: PDF, name: "a.pdf" }, category: "altro", title: "x" }, "u1")).toThrow("Cliente non trovato");
    expect(existsSync(path.join(dir, "uploads", "customers", "nope"))).toBe(false);
  });
});

describe("original name", () => {
  it("is cleaned of paths, control and bidi characters, and shortened", () => {
    expect(cleanFileName("C:\\Users\\x\\..\\preventivo.pdf")).toBe("preventivo.pdf");
    expect(cleanFileName("../../etc/pass\u0000wd\n.pdf")).toBe("passwd.pdf");
    expect(cleanFileName("a\u202eb.pdf")).toBe("ab.pdf");
    const long = cleanFileName(`${"x".repeat(300)}.pdf`);
    expect(long).toHaveLength(200);
    expect(long.endsWith(".pdf")).toBe(true);
    expect(save(PDF, "../../evil/name.pdf").originalName).toBe("name.pdf");
  });
});

describe("metadata", () => {
  it("defaults: today as the date, «bozza» for quotes, amounts only where they make sense", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const q = saveCustomerDocument(db, { customerId, file: { buffer: PDF, name: "q.pdf" }, category: "preventivo", title: "Sito", amountCents: 150000 }, "u1", now);
    expect(q).toMatchObject({ docDate: "2026-12-06", quoteStatus: "bozza", amountCents: 150000 });
    const c = save(PDF, "c.pdf", { category: "contratto", amountCents: 5, quoteStatus: "accettato", docDate: "2026-01-31" });
    expect(c).toMatchObject({ quoteStatus: null, amountCents: null, docDate: "2026-01-31" });
    expect(save(PDF, "f.pdf", { category: "fattura", amountCents: 100 })).toMatchObject({ amountCents: 100, quoteStatus: null });
  });
  it("rejects invalid values", () => {
    expect(() => save(PDF, "a.pdf", { title: "  " })).toThrow();
    expect(() => save(PDF, "a.pdf", { docDate: "2026-02-31" })).toThrow();
    expect(() => save(PDF, "a.pdf", { category: "boh" })).toThrow();
    expect(() => save(PDF, "a.pdf", { amountCents: -1, category: "fattura" })).toThrow();
  });
  it("update changes the metadata only", () => {
    const d = save(PDF, "a.pdf", { category: "preventivo", docDate: "2026-01-01" });
    const u = updateCustomerDocument(db, d.id, { category: "contratto", title: "Nuovo", docDate: "2026-03-03", amountCents: 99, quoteStatus: "accettato", notes: "n" });
    expect(u).toMatchObject({ category: "contratto", title: "Nuovo", docDate: "2026-03-03", amountCents: null, quoteStatus: null, notes: "n" });
    expect([u.path, u.originalName, u.mime, u.size, u.createdAt]).toEqual([d.path, d.originalName, d.mime, d.size, d.createdAt]);
    expect(() => updateCustomerDocument(db, "missing", { category: "altro", title: "x" })).toThrow("Documento non trovato");
  });
  it("lists by document date, then upload time", () => {
    const a = save(PDF, "a.pdf", { docDate: "2026-01-01" });
    const b = save(PDF, "b.pdf", { docDate: "2026-05-01" });
    expect(listCustomerDocuments(db, customerId).map((d) => d.id)).toEqual([b.id, a.id]);
  });
});

describe("delete and path safety", () => {
  it("delete removes the row and the file", () => {
    const d = save(PDF, "a.pdf");
    const abs = readCustomerDocument(db, d.id)!.absPath;
    expect(existsSync(abs)).toBe(true);
    deleteCustomerDocument(db, d.id);
    expect(existsSync(abs)).toBe(false);
    expect(listCustomerDocuments(db, customerId)).toHaveLength(0);
    expect(() => deleteCustomerDocument(db, d.id)).toThrow("Documento non trovato");
  });
  it("a stored path outside the uploads folder is not readable and its file is never deleted", () => {
    const d = save(PDF, "a.pdf");
    db.update(customerDocument).set({ path: "../../../etc/passwd" }).run();
    expect(readCustomerDocument(db, d.id)).toBeNull();
    deleteCustomerDocument(db, d.id); // the row goes, nothing outside is touched
    expect(listCustomerDocuments(db, customerId)).toHaveLength(0);
    expect(readCustomerDocument(db, "missing")).toBeNull();
  });
});
