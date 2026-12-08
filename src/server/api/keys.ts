import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { API_QUOTA_BUCKETS, apiAction, apiKey, user, type ApiQuotas } from "@/db/schema";
import { UserError } from "@/server/errors";
import { normalizeCidr } from "./cidr";
import { DEFAULT_QUOTAS } from "./quota";
import { API_SCOPES, isApiScope, needsSeparationWarning, type ApiScope } from "./scopes";

// ── key format (docs/api/DESIGN.md §3) ──────────────────────────────────────────────────────

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const KEY_RE = /^inkcrm_([a-z2-7]{12})_([A-Za-z0-9_-]{43})$/;

export const CURRENT_PEPPER_VERSION = 1;

export function generateApiKey(): { keyId: string; secret: string; plaintext: string } {
  // 256 is a multiple of 32: the modulo is unbiased
  const keyId = Array.from(randomBytes(12), (b) => ALPHABET[b % 32]).join("");
  const secret = randomBytes(32).toString("base64url");
  return { keyId, secret, plaintext: `inkcrm_${keyId}_${secret}` };
}

export function parseApiKey(s: string): { keyId: string; secret: string } | null {
  const m = KEY_RE.exec(s);
  return m ? { keyId: m[1], secret: m[2] } : null;
}

let warnedPepper = false;

/** Decodes `API_KEY_PEPPER` (hex or base64); null when it is not at least 32 bytes. */
function decodePepper(raw: string): Buffer | null {
  const v = raw.trim();
  const buf = /^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0 ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  return buf.length >= 32 ? buf : null;
}

/**
 * Pepper of a version (only 1 exists: `API_KEY_PEPPER`). In development and tests a missing variable
 * falls back to a fixed value, with one warning; in production it is an error (the deploy check
 * already refuses to start without it).
 */
export function getPepper(version: number, env: Record<string, string | undefined> = process.env): Buffer {
  if (version !== CURRENT_PEPPER_VERSION) throw new Error(`Unknown API key pepper version ${version}`);
  const raw = env.API_KEY_PEPPER?.trim();
  if (raw) {
    const p = decodePepper(raw);
    if (!p) throw new Error("API_KEY_PEPPER must decode to at least 32 bytes (base64 or hex)");
    return p;
  }
  if (env.NODE_ENV === "production") throw new Error("API_KEY_PEPPER is not set");
  if (!warnedPepper) {
    warnedPepper = true;
    console.warn("[api] API_KEY_PEPPER non impostata: uso la chiave di sviluppo (mai in produzione).");
  }
  return createHash("sha256").update("inkarma-crm-api-key-pepper-dev").digest();
}

/** Re-arms the one-time warning of `getPepper` (tests). */
export function resetPepperWarning(): void {
  warnedPepper = false;
}

/** `HMAC-SHA256(pepper_v, secret)`, hex. */
export function hashSecret(secret: string, version: number = CURRENT_PEPPER_VERSION): string {
  return createHmac("sha256", getPepper(version)).update(secret).digest("hex");
}

/** Constant-time comparison of `secret`'s hash with the stored one. */
export function verifySecret(secret: string, storedHash: string, version: number = CURRENT_PEPPER_VERSION): boolean {
  const a = Buffer.from(hashSecret(secret, version), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── management ───────────────────────────────────────────────────────────────────────────────

export const KEY_ADMIN_ONLY = "Solo un amministratore gestisce le chiavi API";
export const KEY_NOT_FOUND = "Chiave API non trovata";
export const KEY_REVOKED = "La chiave è revocata";

export const DEFAULT_EXPIRY_DAYS = 90;
export const MAX_EXPIRY_DAYS = 365;
const DAY_MS = 86_400_000;

/** An API key as the admin page sees it: everything but the secret hash. */
export type ApiKeyInfo = Omit<typeof apiKey.$inferSelect, "secretHash">;

function info(r: typeof apiKey.$inferSelect): ApiKeyInfo {
  const rest: Partial<typeof r> = { ...r };
  delete rest.secretHash;
  return rest as ApiKeyInfo;
}

function assertAdmin(db: Db, id: string) {
  const a = db.select({ role: user.role, isService: user.isService }).from(user).where(eq(user.id, id)).get();
  if (!a || a.role !== "admin" || a.isService) throw new UserError(KEY_ADMIN_ONLY);
}

function validateScopes(scopes: readonly string[]): ApiScope[] {
  const bad = scopes.find((s) => !isApiScope(s));
  if (bad !== undefined) throw new UserError(`Scope sconosciuto: ${bad}`);
  const list = [...new Set(scopes)] as ApiScope[];
  if (list.length === 0) throw new UserError("Seleziona almeno uno scope");
  return list.sort((a, b) => API_SCOPES.findIndex((s) => s.scope === a) - API_SCOPES.findIndex((s) => s.scope === b));
}

function validateCidrs(cidrs: readonly string[] | null | undefined): string[] | null {
  if (!cidrs || cidrs.length === 0) return null;
  return cidrs.map((c) => {
    const n = normalizeCidr(c);
    if (!n) throw new UserError(`Indirizzo o CIDR non valido: ${c}`);
    return n;
  });
}

function validateQuotas(patch: Partial<ApiQuotas> | undefined, max: ApiQuotas): ApiQuotas {
  const out = { ...max };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!(API_QUOTA_BUCKETS as readonly string[]).includes(k)) throw new UserError(`Limite sconosciuto: ${k}`);
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 0) throw new UserError(`Limite non valido per ${k}`);
    if (v > max[k as keyof ApiQuotas]) throw new UserError(`Il limite ${k} non può superare ${max[k as keyof ApiQuotas]}`);
    out[k as keyof ApiQuotas] = v;
  }
  return out;
}

function validateName(name: string): string {
  const n = name.trim();
  if (n.length < 1 || n.length > 80) throw new UserError("Il nome deve avere da 1 a 80 caratteri");
  return n;
}

function validateNote(note: string | undefined): string {
  const n = (note ?? "").trim();
  if (n.length > 500) throw new UserError("La nota può avere al massimo 500 caratteri");
  return n;
}

export type CreateApiKeyInput = {
  name: string;
  note?: string;
  /** The service account the key acts as. */
  userId: string;
  scopes: string[];
  /** 1 to 365, default 90. */
  expiresInDays?: number;
  allowedCidrs?: string[] | null;
  /** Daily limits, each at most the default (§6). */
  quotas?: Partial<ApiQuotas>;
  /** Required with a mail:read + jobs:notify/files:share/customers:contact selection (§4). */
  confirmSeparation?: boolean;
};

/**
 * Creates a key. Returns the plaintext once: only its keyed hash is stored. Admin only; the key
 * must belong to an active service account.
 */
export function createApiKey(
  db: Db,
  input: CreateApiKeyInput,
  byAdminId: string,
  now: Date = new Date(),
): { key: ApiKeyInfo; plaintext: string } {
  assertAdmin(db, byAdminId);
  const acct = db.select({ banned: user.banned }).from(user).where(and(eq(user.id, input.userId), eq(user.isService, true))).get();
  if (!acct) throw new UserError("Account di servizio non trovato");
  if (acct.banned) throw new UserError("L'account di servizio è disattivato");
  const name = validateName(input.name);
  const note = validateNote(input.note);
  const scopes = validateScopes(input.scopes);
  if (needsSeparationWarning(scopes) && !input.confirmSeparation) {
    throw new UserError("Leggere la posta e poter contattare terzi nella stessa chiave espone a prompt injection: conferma esplicitamente");
  }
  const days = input.expiresInDays ?? DEFAULT_EXPIRY_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) throw new UserError(`La scadenza deve essere da 1 a ${MAX_EXPIRY_DAYS} giorni`);
  const allowedCidrs = validateCidrs(input.allowedCidrs);
  const quotas = validateQuotas(input.quotas, DEFAULT_QUOTAS);

  for (let attempt = 0; ; attempt++) {
    const { keyId, secret, plaintext } = generateApiKey();
    const id = randomUUID();
    try {
      db.insert(apiKey)
        .values({
          id,
          name,
          note,
          keyId,
          secretHash: hashSecret(secret, CURRENT_PEPPER_VERSION),
          pepperVersion: CURRENT_PEPPER_VERSION,
          userId: input.userId,
          scopes,
          allowedCidrs,
          quotas,
          createdById: byAdminId,
          createdAt: now,
          expiresAt: new Date(now.getTime() + days * DAY_MS),
        })
        .run();
      return { key: info(db.select().from(apiKey).where(eq(apiKey.id, id)).get()!), plaintext };
    } catch (e) {
      if (attempt >= 3 || !/UNIQUE/i.test((e as Error).message)) throw e; // keyId collision: draw another
    }
  }
}

function loadKey(db: Db, id: string) {
  const r = db.select().from(apiKey).where(eq(apiKey.id, id)).get();
  if (!r) throw new UserError(KEY_NOT_FOUND);
  return r;
}

/** Revokes a key at once and cancels the approval requests it still has pending (same transaction). Idempotent. */
export function revokeApiKey(db: Db, id: string, byAdminId: string, now: Date = new Date()): ApiKeyInfo {
  assertAdmin(db, byAdminId);
  const k = loadKey(db, id);
  if (k.revokedAt) return info(k);
  db.transaction((tx) => {
    tx.update(apiKey).set({ revokedAt: now, revokedById: byAdminId }).where(eq(apiKey.id, id)).run();
    tx.update(apiAction)
      .set({ status: "cancelled", decidedAt: now })
      .where(and(eq(apiAction.apiKeyId, id), eq(apiAction.status, "pending")))
      .run();
  });
  return info(loadKey(db, id));
}

export type UpdateApiKeyInput = {
  name?: string;
  note?: string;
  /** Only a subset of the current scopes: widening needs a new key. */
  scopes?: string[];
  allowedCidrs?: string[] | null;
  /** Each limit at most the current one. */
  quotas?: Partial<ApiQuotas>;
};

/** Edits a live key. Scopes and quotas can only shrink; anything else needs a new key. */
export function updateApiKey(db: Db, id: string, patch: UpdateApiKeyInput, byAdminId: string): ApiKeyInfo {
  assertAdmin(db, byAdminId);
  const k = loadKey(db, id);
  if (k.revokedAt) throw new UserError(KEY_REVOKED);
  const set: Partial<typeof apiKey.$inferInsert> = {};
  if (patch.name !== undefined) set.name = validateName(patch.name);
  if (patch.note !== undefined) set.note = validateNote(patch.note);
  if (patch.scopes !== undefined) {
    const scopes = validateScopes(patch.scopes);
    const widened = scopes.filter((s) => !k.scopes.includes(s));
    if (widened.length > 0) throw new UserError("Gli scope si possono solo ridurre: per allargarli crea una nuova chiave");
    set.scopes = scopes;
  }
  if (patch.allowedCidrs !== undefined) set.allowedCidrs = validateCidrs(patch.allowedCidrs);
  if (patch.quotas !== undefined) {
    try {
      set.quotas = validateQuotas(patch.quotas, { ...DEFAULT_QUOTAS, ...k.quotas });
    } catch (e) {
      if (e instanceof UserError && e.message.includes("non può superare")) {
        throw new UserError("I limiti si possono solo ridurre: per alzarli crea una nuova chiave");
      }
      throw e;
    }
  }
  if (Object.keys(set).length > 0) db.update(apiKey).set(set).where(eq(apiKey.id, id)).run();
  return info(loadKey(db, id));
}
