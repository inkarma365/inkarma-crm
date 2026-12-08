/** Helpers shared by the two `ImapPort` adapters: folder roles. Pure. */
import type { SpecialUse } from "@/domain/mail/types";

const FROM_SPECIAL_USE: Record<string, SpecialUse> = {
  "\\inbox": "inbox",
  "\\sent": "sent",
  "\\drafts": "drafts",
  "\\junk": "junk",
  "\\trash": "trash",
  "\\archive": "archive",
};

/** Common folder names (lowercase), for servers without SPECIAL-USE. */
const FROM_NAME: Record<string, SpecialUse> = {
  inbox: "inbox",
  sent: "sent",
  "sent items": "sent",
  "sent messages": "sent",
  "sent mail": "sent",
  "posta inviata": "sent",
  inviata: "sent",
  inviati: "sent",
  "elementi inviati": "sent",
  drafts: "drafts",
  bozze: "drafts",
  junk: "junk",
  "junk e-mail": "junk",
  "junk email": "junk",
  spam: "junk",
  "posta indesiderata": "junk",
  trash: "trash",
  cestino: "trash",
  "deleted items": "trash",
  "deleted messages": "trash",
  "posta eliminata": "trash",
  "elementi eliminati": "trash",
  archive: "archive",
  archives: "archive",
  archivio: "archive",
};

export type RawFolder = { path: string; name: string; delimiter: string; specialUse?: string };

/**
 * One role per folder, each role (but `altro`) given at most once: what the server declares wins,
 * then the common names, only for top-level folders (or direct children of INBOX).
 */
export function assignSpecialUses(folders: readonly RawFolder[]): Map<string, SpecialUse> {
  const out = new Map<string, SpecialUse>();
  const taken = new Set<SpecialUse>();
  const give = (path: string, use: SpecialUse) => {
    if (out.has(path) || taken.has(use)) return;
    out.set(path, use);
    taken.add(use);
  };
  for (const f of folders) if (f.path.toUpperCase() === "INBOX") give(f.path, "inbox");
  for (const f of folders) {
    const use = f.specialUse ? FROM_SPECIAL_USE[f.specialUse.toLowerCase()] : undefined;
    if (use) give(f.path, use);
  }
  for (const f of folders) {
    const parts = f.delimiter ? f.path.split(f.delimiter) : [f.path];
    if (parts.length > 2 || (parts.length === 2 && parts[0].toUpperCase() !== "INBOX")) continue;
    const use = FROM_NAME[f.name.trim().toLowerCase()];
    if (use && use !== "inbox") give(f.path, use);
  }
  for (const f of folders) if (!out.has(f.path)) out.set(f.path, "altro");
  return out;
}
