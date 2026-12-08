/**
 * Import of a skill: a `SKILL.md`, or a `.zip` with `SKILL.md` at its root or in its only folder.
 * The archive is untrusted: names, types and sizes are checked on its index before anything is
 * unpacked, and only text files are ever read.
 */
import { eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import type { Db } from "@/db/client";
import { aiSkill } from "@/db/schema";
import type { SkillFile } from "@/domain/mail/types";
import { skillSchema } from "@/domain/mail/validation";
import { UserError } from "@/server/errors";
import { assertMailAdmin, type MailUser } from "@/server/mail/access";
import { createSkill, updateSkill, type SkillWithAccounts } from "./skills";

export const SKILL_ZIP_MAX_BYTES = 2 * 1024 * 1024;
export const SKILL_ZIP_MAX_FILES = 100;
export const SKILL_TEXT_MAX_BYTES = 512 * 1024;
const TEXT_FILE = /\.(md|txt|json|csv|yaml|yml)$/i;
/** Added by the operating system, not part of the skill. */
const SYSTEM_FILE = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._)/;

export type SkillImportPreview = {
  name: string;
  title: string;
  description: string;
  body: string;
  files: SkillFile[];
  /** Italian notes about what was left out. */
  warnings: string[];
};

const DAMAGED = "File .zip non leggibile o danneggiato";

type Entry = { path: string; size: number; symlink: boolean };

/** The central directory of the archive (what `unzipSync` unpacks), without unpacking anything. */
function readIndex(zip: Uint8Array): Entry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new UserError(DAMAGED);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new UserError(DAMAGED);
  // folders count too, but generously: the real limit is on files
  if (count > SKILL_ZIP_MAX_FILES * 3) throw new UserError(`Troppi file nel .zip (massimo ${SKILL_ZIP_MAX_FILES})`);
  const entries: Entry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || view.getUint32(at, true) !== 0x02014b50) throw new UserError(DAMAGED);
    const system = view.getUint8(at + 5);
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const original = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const attributes = view.getUint32(at + 38, true);
    if (method !== 0 && method !== 8) throw new UserError(DAMAGED);
    entries.push({
      path: decoder.decode(zip.subarray(at + 46, at + 46 + nameLength)),
      // the bytes that unpacking would allocate, whichever the method
      size: method === 0 ? Math.max(compressed, original) : original,
      // Unix archives keep the file mode in the high half of the external attributes
      symlink: system === 3 && ((attributes >>> 16) & 0xf000) === 0xa000,
    });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

function assertSafePath(path: string): void {
  if (
    path.startsWith("/") ||
    /^[a-z]:/i.test(path) ||
    path.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(path) ||
    path.split("/").includes("..")
  ) {
    throw new UserError("Il .zip contiene percorsi non ammessi («..», percorsi assoluti o caratteri strani)");
  }
}

function decodeText(bytes: Uint8Array, path: string): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new UserError(`Il file «${path}» non è un testo UTF-8`);
  }
  if (text.includes("\u0000")) throw new UserError(`Il file «${path}» non è un testo`);
  return text.replace(/\r\n?/g, "\n");
}

const unquote = (v: string): string => {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n");
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};

/** Folded text: lines of a paragraph joined with a space, blank lines kept. */
const fold = (lines: string[]): string =>
  lines.reduce((out, line) => (line === "" ? `${out}\n` : out === "" || out.endsWith("\n") ? out + line : `${out} ${line}`), "");

/**
 * The simple YAML a SKILL.md header uses: `key: value`, quoted values, `|` and `>` blocks, plain
 * values continued on indented lines. Nested maps and lists are ignored.
 */
export function parseFrontmatter(text: string): { fields: Record<string, string>; body: string } | null {
  const match = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!match) return null;
  const lines = match[1].split("\n");
  const fields: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const pair = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/.exec(lines[i]);
    if (!pair) continue;
    const key = pair[1].toLowerCase();
    const value = (pair[2] ?? "").trim();
    const continuation: string[] = [];
    while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]) || lines[i + 1].trim() === "")) continuation.push(lines[++i]);
    const indent = Math.min(...continuation.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length), Infinity);
    const unindented = continuation.map((l) => (l.trim() ? l.slice(indent) : ""));
    const block = /^([|>])[+-]?$/.exec(value);
    if (block) fields[key] = (block[1] === "|" ? unindented.join("\n") : fold(unindented)).trim();
    else if (value) fields[key] = unquote(fold([value, ...unindented]).trim());
  }
  return { fields, body: text.slice(match[0].length).trim() };
}

function fromSkillMd(text: string, files: SkillFile[], warnings: string[]): SkillImportPreview {
  const parsed = parseFrontmatter(text);
  if (!parsed) throw new UserError("SKILL.md deve iniziare con l'intestazione tra due righe «---», con name e description");
  const { name, description, title } = parsed.fields;
  if (!name) throw new UserError("Nell'intestazione di SKILL.md manca «name»");
  if (!description) throw new UserError("Nell'intestazione di SKILL.md manca «description»");
  const checked = skillSchema.safeParse({
    name,
    title: (title ?? /^#[ \t]+(.+)$/m.exec(parsed.body)?.[1] ?? "").trim().slice(0, 120),
    description,
    body: parsed.body,
    files,
  });
  if (!checked.success) throw new UserError(checked.error.issues[0]?.message ?? "Skill non valida");
  const out = checked.data;
  return { name: out.name, title: out.title, description: out.description, body: out.body, files: out.files, warnings };
}

function fromZip(zip: Uint8Array): SkillImportPreview {
  if (zip.length > SKILL_ZIP_MAX_BYTES) throw new UserError("Il .zip supera 2 MB");
  const entries = readIndex(zip);
  const seen = new Set<string>();
  for (const e of entries) {
    assertSafePath(e.path);
    if (e.symlink) throw new UserError("Il .zip contiene collegamenti simbolici: non sono ammessi");
    if (seen.has(e.path)) throw new UserError("Il .zip contiene due file con lo stesso nome");
    seen.add(e.path);
  }
  const files = entries.filter((e) => !e.path.endsWith("/") && !SYSTEM_FILE.test(e.path));
  if (files.length > SKILL_ZIP_MAX_FILES) throw new UserError(`Troppi file nel .zip (massimo ${SKILL_ZIP_MAX_FILES})`);

  const top = new Set(files.map((f) => f.path.split("/")[0]));
  const root = files.some((f) => f.path === "SKILL.md")
    ? ""
    : top.size === 1 && files.some((f) => f.path === `${[...top][0]}/SKILL.md`)
      ? `${[...top][0]}/`
      : null;
  if (root === null) throw new UserError("Nel .zip non c'è SKILL.md (alla radice o nell'unica cartella)");

  const wanted = files.filter((f) => TEXT_FILE.test(f.path));
  if (wanted.reduce((n, f) => n + f.size, 0) > SKILL_TEXT_MAX_BYTES) throw new UserError("I file di testo superano 512 KB in totale");
  const skipped = files.filter((f) => !TEXT_FILE.test(f.path)).map((f) => f.path.slice(root.length));
  const warnings = skipped.length
    ? [`Ignorati perché non sono testi (.md, .txt, .json, .csv, .yaml): ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? "…" : ""}`]
    : [];

  const names = new Set(wanted.map((f) => f.path));
  const TOO_BIG = "I file di testo superano 512 KB in totale";
  let unpacked: Record<string, Uint8Array>;
  try {
    // fflate reads the sizes on its own (zip64 fields included) and allocates what it reads: the
    // limit is checked again on its numbers, before anything is unpacked
    let total = 0;
    unpacked = unzipSync(zip, {
      filter: (f) => {
        if (!names.has(f.name)) return false;
        total += f.originalSize;
        if (f.originalSize > SKILL_TEXT_MAX_BYTES || total > SKILL_TEXT_MAX_BYTES) throw new UserError(TOO_BIG);
        return true;
      },
    });
  } catch (e) {
    throw e instanceof UserError ? e : new UserError(DAMAGED);
  }
  let skillMd: string | null = null;
  const extra: SkillFile[] = [];
  for (const { path } of wanted) {
    const bytes = unpacked[path];
    if (!bytes) throw new UserError(DAMAGED);
    const relative = path.slice(root.length);
    const content = decodeText(bytes, relative);
    if (relative === "SKILL.md") skillMd = content;
    else extra.push({ path: relative, content });
  }
  if (skillMd === null) throw new UserError(DAMAGED);
  extra.sort((a, b) => a.path.localeCompare(b.path));
  return fromSkillMd(skillMd, extra, warnings);
}

/** What would be saved from an uploaded `SKILL.md` or `.zip`. Throws `UserError` with the reason. */
export function previewSkillImport(buffer: Uint8Array): SkillImportPreview {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 3 || buffer[2] === 5)) {
    return fromZip(buffer);
  }
  if (buffer.length > SKILL_TEXT_MAX_BYTES) throw new UserError("SKILL.md supera 512 KB");
  return fromSkillMd(decodeText(buffer, "SKILL.md"), [], []);
}

/** A new skill, or a new version of the one with the same name (its mailboxes and on/off stay). */
export function saveSkillImport(db: Db, admin: MailUser, preview: SkillImportPreview, now: Date = new Date()): SkillWithAccounts {
  assertMailAdmin(admin);
  const { name, title, description, body, files } = preview;
  const skill = { name, title, description, body, files };
  const existing = db.select().from(aiSkill).where(eq(aiSkill.name, skill.name)).get();
  return existing
    ? updateSkill(db, admin, existing.id, { ...skill, enabled: existing.enabled }, { source: "caricata", now })
    : createSkill(db, admin, skill, { source: "caricata", now });
}
