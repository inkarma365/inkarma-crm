import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { brandAsset } from "@/db/schema";
import { readImageInfo, type ImageInfo } from "@/domain/image-header";
import { UserError, userError } from "@/server/errors";
import type { Deps } from "@/server/deps";
import msg from "@/i18n/messages/server-core";

export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MIN_SIDE = 64;
export const LOGO_MAX_SIDE = 4000;
export const LOGO_MIN_RATIO = 0.5;
export const LOGO_MAX_RATIO = 10;
/** Characters of the sha256 in the public URL. */
export const LOGO_HASH_LENGTH = 16;

export type BrandLogo = {
  mime: "image/png" | "image/jpeg";
  bytes: Buffer;
  sha256: string;
  width: number;
  height: number;
  originalName: string;
  updatedAt: Date;
  /** `data:<mime>;base64,...`, for react-pdf. */
  dataUrl: string;
};

let cache: BrandLogo | null = null;

/** The current logo, or null. A light select on the hash first: the bytes are read only when it changed. */
export function getBrandLogo(db: Db): BrandLogo | null {
  const head = db.select({ sha256: brandAsset.sha256 }).from(brandAsset).where(eq(brandAsset.kind, "logo")).get();
  if (!head) {
    cache = null;
    return null;
  }
  if (cache?.sha256 === head.sha256) return cache;
  const row = db.select().from(brandAsset).where(eq(brandAsset.kind, "logo")).get();
  if (!row) return null;
  const bytes = Buffer.from(row.bytes);
  const mime = row.mime === "image/jpeg" ? "image/jpeg" : "image/png";
  cache = {
    mime,
    bytes,
    sha256: row.sha256,
    width: row.width,
    height: row.height,
    originalName: row.originalName,
    updatedAt: row.updatedAt,
    dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
  };
  return cache;
}

/** Throws a UserError (Italian) when the file is not an acceptable logo. */
export function validateLogo(bytes: Uint8Array): ImageInfo {
  if (bytes.length === 0) throw userError(msg, "file.empty");
  if (bytes.length > LOGO_MAX_BYTES) throw userError(msg, "brandLogo.tooBig");
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || head.startsWith("<?xml")) {
    throw userError(msg, "brandLogo.svg");
  }
  const info = readImageInfo(bytes);
  if (!info) throw userError(msg, "brandLogo.format");
  if (info.unsupported) throw userError(msg, "brandLogo.unsupported");
  if (Math.min(info.width, info.height) < LOGO_MIN_SIDE) {
    throw userError(msg, "brandLogo.small", { side: LOGO_MIN_SIDE });
  }
  if (Math.max(info.width, info.height) > LOGO_MAX_SIDE) {
    throw userError(msg, "brandLogo.large", { side: LOGO_MAX_SIDE });
  }
  const ratio = info.width / info.height;
  if (ratio < LOGO_MIN_RATIO || ratio > LOGO_MAX_RATIO) {
    throw userError(msg, "brandLogo.ratio");
  }
  return info;
}

/** File name for the UI: no path, no control characters, at most 200 characters. */
function cleanName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (base || "logo").slice(0, 200);
}

/** Validates and stores the logo (replaces the current one). */
export function saveBrandLogo(
  db: Db,
  input: { bytes: Uint8Array; originalName: string; byUserId: string | null },
  deps: Pick<Deps, "now">,
): BrandLogo {
  const info = validateLogo(input.bytes);
  const bytes = Buffer.from(input.bytes);
  const row = {
    mime: info.mime,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: info.width,
    height: info.height,
    originalName: cleanName(input.originalName),
    updatedAt: deps.now(),
    updatedById: input.byUserId,
  };
  db.insert(brandAsset)
    .values({ kind: "logo", ...row })
    .onConflictDoUpdate({ target: brandAsset.kind, set: row })
    .run();
  cache = null;
  return getBrandLogo(db)!;
}

export function removeBrandLogo(db: Db): void {
  db.delete(brandAsset).where(eq(brandAsset.kind, "logo")).run();
  cache = null;
}

/** Public, immutable URL of this logo version. */
export function logoUrl(baseUrl: string, logo: Pick<BrandLogo, "sha256">): string {
  return `${baseUrl.replace(/\/+$/, "")}/brand/logo/${logo.sha256.slice(0, LOGO_HASH_LENGTH)}`;
}
