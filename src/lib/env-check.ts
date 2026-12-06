import { randomUUID } from "node:crypto";
import { statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

type Env = Record<string, string | undefined>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseUrl(v: string): URL | null {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** Strict base64 that decodes to exactly 32 bytes (Buffer.from ignores invalid characters). */
function isKey32(v: string): boolean {
  const s = v.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) return false;
  return Buffer.from(s, "base64").length === 32;
}

function dataDirError(raw: string): string | null {
  const dir = path.resolve(/*turbopackIgnore: true*/ raw);
  let isDir: boolean;
  try {
    isDir = statSync(/*turbopackIgnore: true*/ dir).isDirectory();
  } catch {
    return `DATA_DIR non esiste: ${dir}. Crea la cartella (fuori dalla cartella dell'app) o correggi il percorso.`;
  }
  if (!isDir) return `DATA_DIR non è una cartella: ${dir}.`;
  // a real write: access(W_OK) is unreliable on Windows and on some mounts
  const probe = path.join(dir, `.write-test-${randomUUID()}`);
  try {
    writeFileSync(/*turbopackIgnore: true*/ probe, "");
    unlinkSync(/*turbopackIgnore: true*/ probe);
  } catch {
    return `DATA_DIR non è scrivibile dall'utente del processo: ${dir}.`;
  }
  return null;
}

/**
 * Problems with the production configuration, one Italian message per problem (empty = ok).
 * Pure apart from the DATA_DIR probe (stat + a temporary file). Called at startup by
 * instrumentation.ts when NODE_ENV=production; dev and tests never call it.
 * - SECRETS_KEY: base64 of exactly 32 bytes (losing or changing it makes stored secrets unreadable);
 * - BETTER_AUTH_SECRET: at least 32 characters;
 * - BETTER_AUTH_URL: an https URL (secure session cookies; http only on localhost, for e2e);
 * - PUBLIC_BASE_URL: an https URL (http only on localhost, for the e2e production server);
 * - TRUSTED_PROXY_HOPS: when set, a whole number from 0 to 10 (see src/lib/client-ip.ts);
 * - DATA_DIR: set, an existing writable directory (a typo must not start an empty database elsewhere);
 * - HETZNER_WEBDAV_URL/USER/PASS/ROOT: all four or none (a half configuration would show "Non configurato"
 *   with no hint why), the URL https (http only on localhost), the root a folder name that is not "/" or ".."
 *   (the CRM never leaves it); FILES_MAX_UPLOAD_MB a positive whole number; FILES_LOCAL_ROOT absolute.
 */
export function productionEnvErrors(env: Env): string[] {
  const errors: string[] = [];
  const val = (k: string) => env[k]?.trim() || "";

  const key = val("SECRETS_KEY");
  if (!key) errors.push("SECRETS_KEY non impostata: serve una chiave di 32 byte in base64 (openssl rand -base64 32).");
  else if (!isKey32(key)) errors.push("SECRETS_KEY non valida: deve essere esattamente 32 byte codificati in base64.");

  const secret = val("BETTER_AUTH_SECRET");
  if (!secret) errors.push("BETTER_AUTH_SECRET non impostata: serve una stringa casuale di almeno 32 caratteri.");
  else if (secret.length < 32) errors.push(`BETTER_AUTH_SECRET troppo corta (${secret.length} caratteri): ne servono almeno 32.`);

  const authUrl = val("BETTER_AUTH_URL");
  if (!authUrl) errors.push("BETTER_AUTH_URL non impostato: indica l'indirizzo del CRM, ad esempio https://crm.inkarma.it.");
  else {
    const u = parseUrl(authUrl);
    if (!u) errors.push(`BETTER_AUTH_URL non valido: «${authUrl}» non è un indirizzo http(s).`);
    else if (u.protocol !== "https:" && !LOOPBACK.has(u.hostname)) {
      errors.push(`BETTER_AUTH_URL non valido: «${authUrl}» deve essere un indirizzo https (cookie di sessione sicuri).`);
    }
  }

  const hops = val("TRUSTED_PROXY_HOPS");
  if (hops && !(/^\d+$/.test(hops) && Number(hops) <= 10)) {
    errors.push(`TRUSTED_PROXY_HOPS non valido: «${hops}» deve essere un numero intero da 0 a 10 (oppure non impostato per usare X-Real-IP).`);
  }

  const base = val("PUBLIC_BASE_URL");
  if (!base) errors.push("PUBLIC_BASE_URL non impostato: indica l'indirizzo pubblico https del CRM (link nelle email e QR).");
  else {
    const u = parseUrl(base);
    if (!u || (u.protocol !== "https:" && !LOOPBACK.has(u.hostname))) {
      errors.push(`PUBLIC_BASE_URL non valido: «${base}» deve essere un indirizzo https (link e QR stampati sono permanenti).`);
    }
  }

  const dataDir = val("DATA_DIR");
  if (!dataDir) errors.push("DATA_DIR non impostata: indica la cartella dei dati (database e allegati) fuori dalla cartella dell'app.");
  else {
    const e = dataDirError(dataDir);
    if (e) errors.push(e);
  }
  errors.push(...filesEnvErrors(env));
  return errors;
}

const HETZNER_VARS = ["HETZNER_WEBDAV_URL", "HETZNER_WEBDAV_USER", "HETZNER_WEBDAV_PASS", "HETZNER_WEBDAV_ROOT"] as const;

/** Problems with the file-archive variables (messages name variables, never values). */
function filesEnvErrors(env: Env): string[] {
  const errors: string[] = [];
  const val = (k: string) => env[k]?.trim() || "";

  const set = HETZNER_VARS.filter((k) => val(k));
  if (set.length > 0 && set.length < HETZNER_VARS.length) {
    const missing = HETZNER_VARS.filter((k) => !val(k));
    errors.push(`Hetzner Storage Box configurato a metà: manca ${missing.join(", ")}. Imposta tutte e quattro le variabili HETZNER_WEBDAV_* oppure nessuna.`);
  }
  const url = val("HETZNER_WEBDAV_URL");
  if (url) {
    const u = parseUrl(url);
    if (!u || (u.protocol !== "https:" && !LOOPBACK.has(u.hostname))) {
      errors.push("HETZNER_WEBDAV_URL non valido: deve essere un indirizzo https (le credenziali viaggiano in ogni richiesta).");
    }
  }
  const root = val("HETZNER_WEBDAV_ROOT");
  if (root && (root.split("/").every((s) => s === "" || s === ".") || root.split("/").includes(".."))) {
    errors.push("HETZNER_WEBDAV_ROOT non valida: indica una cartella del box (ad esempio /crm-file), non la cartella principale e senza «..».");
  }
  const max = val("FILES_MAX_UPLOAD_MB");
  if (max && !(/^\d+$/.test(max) && Number(max) >= 1)) {
    errors.push(`FILES_MAX_UPLOAD_MB non valido: «${max}» deve essere un numero intero di megabyte, almeno 1.`);
  }
  const local = val("FILES_LOCAL_ROOT");
  if (local && !path.isAbsolute(local)) {
    errors.push("FILES_LOCAL_ROOT non valido: deve essere un percorso assoluto (la cartella dei file sul server).");
  }
  return errors;
}
