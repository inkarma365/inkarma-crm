// What the public page `/t/<token>` may show: the share's own data and its files, and nothing else
// of the CRM (no customer, no internal ids besides the share's, no other shares).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { user } from "@/db/schema";
import type { Settings } from "@/domain/defaults";
import { getSettings } from "@/server/settings";
import { unlockCookieName, verifyUnlockCookie } from "./shares-access";
import { resolveShareToken } from "./shares";
import { getDriver } from "./storage";
import type { DriveEntry, StorageDriver } from "./types";

/** Entries listed on the page (files only; more are reachable through "Scarica tutto"). */
export const PUBLIC_LIST_MAX = 500;
const MAX_DEPTH = 12;

export type PublicFile = { path: string; /** Shown name, relative to the shared item. */ name: string; size: number | null };
export type PublicItem = {
  path: string;
  name: string;
  type: "file" | "dir";
  size: number | null;
  /** Files inside a shared folder (flat, with their folder in `name`). */
  files: PublicFile[];
};

type Company = Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;

export type PublicShareView =
  | { kind: "not_found"; company: Company }
  | { kind: "closed"; reason: "scaduto" | "revocato" | "file_eliminati"; company: Company }
  | { kind: "password"; company: Company }
  | { kind: "unavailable"; company: Company }
  | {
      kind: "ok";
      company: Company;
      title: string;
      message: string | null;
      sender: string | null;
      expiresAt: Date | null;
      items: PublicItem[];
      fileCount: number;
      totalBytes: number;
      /** The listing stopped at PUBLIC_LIST_MAX files. */
      truncated: boolean;
      /** Personal link: the address the email went to (shown as "per <email>"). */
      recipientEmail: string | null;
    };

const byName = (a: DriveEntry, b: DriveEntry) => (a.type === b.type ? a.name.localeCompare(b.name, "it") : a.type === "dir" ? -1 : 1);

/** Lists the files below a shared folder, depth first, stopping at `room` files. */
async function collectFiles(driver: StorageDriver, root: string, room: number): Promise<{ files: PublicFile[]; truncated: boolean }> {
  const files: PublicFile[] = [];
  let truncated = false;
  const visit = async (dir: string, rel: string, depth: number): Promise<void> => {
    const entries = (await driver.list(dir)).sort(byName);
    for (const e of entries) {
      if (truncated) return;
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.type === "file") {
        if (files.length >= room) {
          truncated = true;
          return;
        }
        files.push({ path: e.path, name, size: e.size });
      } else if (depth < MAX_DEPTH) {
        await visit(e.path, name, depth + 1);
      }
    }
  };
  await visit(root, "", 0);
  return { files, truncated };
}

/**
 * The page's data for a token. `getCookie` reads a request cookie by name: a share with a password
 * shows only the password form until a valid unlock cookie for it arrives.
 */
export async function loadPublicShare(
  db: Db,
  token: string,
  getCookie: (name: string) => string | null | undefined,
  now: Date,
): Promise<PublicShareView> {
  const company = pickCompany(getSettings(db).company);
  const r = resolveShareToken(db, token, now);
  if (!r.ok) return r.reason === "non_trovato" ? { kind: "not_found", company } : { kind: "closed", reason: r.reason, company };
  const { share, recipient } = r;
  if (share.passwordHash && !verifyUnlockCookie(getCookie(unlockCookieName(share.id)), share.id, now)) {
    return { kind: "password", company };
  }

  const items: PublicItem[] = [];
  let fileCount = 0;
  let totalBytes = 0;
  let truncated = false;
  try {
    const driver = getDriver(share.storage);
    for (const p of share.paths) {
      const entry = await driver.stat(p);
      if (!entry) continue; // deleted from the storage meanwhile
      const name = entry.name || p.slice(p.lastIndexOf("/") + 1);
      if (entry.type === "file") {
        items.push({ path: p, name, type: "file", size: entry.size, files: [] });
        fileCount += 1;
        totalBytes += entry.size ?? 0;
        continue;
      }
      const room = PUBLIC_LIST_MAX - fileCount;
      const { files, truncated: cut } = room > 0 ? await collectFiles(driver, p, room) : { files: [], truncated: true };
      items.push({ path: p, name, type: "dir", size: null, files });
      fileCount += files.length;
      totalBytes += files.reduce((n, f) => n + (f.size ?? 0), 0);
      truncated ||= cut;
    }
  } catch (e) {
    console.error("[shares] pagina pubblica: archivio non leggibile", e instanceof Error ? e.message : e);
    return { kind: "unavailable", company };
  }
  if (items.length === 0) return { kind: "closed", reason: "file_eliminati", company };

  return {
    kind: "ok",
    company,
    title: share.title,
    message: share.message,
    sender: db.select({ name: user.name }).from(user).where(eq(user.id, share.createdById)).get()?.name ?? null,
    expiresAt: share.expiresAt,
    items,
    fileCount,
    totalBytes,
    truncated,
    recipientEmail: recipient?.email ?? null,
  };
}

function pickCompany(c: Settings["company"]): Company {
  return { name: c.name, legalName: c.legalName, vat: c.vat, address: c.address, phone: c.phone, email: c.email, website: c.website };
}

/** Company contacts only (the not-found page has no share to load). */
export function publicCompany(db: Db): Company {
  return pickCompany(getSettings(db).company);
}
