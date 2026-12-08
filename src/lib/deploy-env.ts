// Explicit .ts extension: also bundled into scripts/check-env.mjs (scripts/deploy.sh) by esbuild.
import path from "node:path";
import { productionEnvErrors } from "./env-check.ts";

type Env = Record<string, string | undefined>;

export type DeployEnvReport = { errors: string[]; warnings: string[] };

/** True when `child` is `parent` or inside it (both absolute). */
function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** `API_KEY_PEPPER`: base64 or hex that decodes to at least 32 bytes (same rule as src/server/api/keys.ts). */
function pepperIsValid(v: string): boolean {
  const hex = /^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0;
  if (!hex && !/^[A-Za-z0-9+/_-]+={0,2}$/.test(v)) return false;
  return Buffer.from(v, hex ? "hex" : "base64").length >= 32;
}

/** The variables the CRM reads: scripts/check-env.ts takes these from the process environment too. */
export const DEPLOY_ENV_KEYS = [
  "DATA_DIR", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "SECRETS_KEY", "PUBLIC_BASE_URL", "PORT",
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "SMTP_HOST", "MAIL_FROM",
  "MAIL_TRANSPORT", "TRUSTED_PROXY_HOPS", "AUTH_RATE_LIMIT_DISABLED",
  "GOOGLE_PLACES_API_KEY", "NEXT_PUBLIC_GOOGLE_PLACES_API_KEY", "PLACES_TRANSPORT",
  "MONITOR_WORKER", "DOMAIN_LOOKUP", "FILES_LOCAL_ROOT", "FILES_MAX_UPLOAD_MB",
  "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET",
  "HETZNER_WEBDAV_URL", "HETZNER_WEBDAV_USER", "HETZNER_WEBDAV_PASS", "HETZNER_WEBDAV_ROOT",
  "OPENROUTER_API_KEY", "OPENROUTER_TRANSPORT", "MAIL_IMAP_TRANSPORT", "MAIL_SYNC",
  "TICKET_WORKER", "TICKET_DNS", "API_KEY_PEPPER", "API_DISABLED",
] as const;

/**
 * Checks of the server's .env for a deploy (scripts/check-env.ts, run in the app folder before
 * every deploy and by hand). Messages name variables and problems, never values.
 * Errors: everything productionEnvErrors refuses at start-up, plus a missing .env, a .env readable
 * by others, no PORT, DATA_DIR inside the app folder (a deploy replaces that folder) and the
 * test-only switches (AUTH_RATE_LIMIT_DISABLED, fake Places, OpenRouter and IMAP transports). Warnings: features that will be off (push, email, mail assistant) or surprising.
 * `envMode` is the .env permission bits (null = no .env); `appDir` and relative DATA_DIR resolve
 * against the current directory, which is the app folder for the server and for the scripts.
 */
export function deployEnvReport(env: Env, opts: { appDir: string; envMode: number | null; platform?: NodeJS.Platform }): DeployEnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const val = (k: string) => env[k]?.trim() || "";

  if (opts.envMode === null) {
    errors.push(".env non trovato nella cartella dell'app: crealo (vedi docs/deploy.md) prima del deploy.");
    return { errors, warnings };
  }
  // POSIX permissions only: Windows reports 0o666 for every writable file
  if ((opts.platform ?? process.platform) !== "win32" && (opts.envMode & 0o077) !== 0) {
    errors.push(`.env leggibile da altri utenti (permessi ${(opts.envMode & 0o777).toString(8)}): esegui chmod 600 .env.`);
  }

  errors.push(...productionEnvErrors(env));

  // external API (docs/api/DESIGN.md §3): the pepper of the key hashes is required unless the API is switched off
  if (val("API_DISABLED") !== "1") {
    const pepper = val("API_KEY_PEPPER");
    if (!pepper) {
      errors.push("API_KEY_PEPPER non impostata: serve per le chiavi dell'API esterna (almeno 32 byte, openssl rand -base64 32). Per tenere l'API spenta imposta API_DISABLED=1.");
    } else if (!pepperIsValid(pepper)) {
      errors.push("API_KEY_PEPPER non valida: deve essere di almeno 32 byte, in base64 o esadecimale.");
    }
  }

  const port = val("PORT");
  if (!port) errors.push("PORT non impostata: indica la porta del sito Node di CloudPanel (la stessa del proxy nginx).");
  else if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) errors.push("PORT non valida: deve essere un numero da 1 a 65535.");

  const dataDir = val("DATA_DIR");
  if (dataDir) {
    const appDir = path.resolve(opts.appDir);
    if (isInside(path.resolve(dataDir), appDir)) {
      errors.push("DATA_DIR è dentro la cartella dell'app: il deploy sostituisce quella cartella. Usa una cartella fuori (es. /home/<utente>/crm-data).");
    }
  }

  for (const k of ["PLACES_TRANSPORT", "OPENROUTER_TRANSPORT", "MAIL_IMAP_TRANSPORT", "TICKET_DNS"]) {
    if (val(k) === "fake") errors.push(`${k}=fake è solo per test ed e2e: toglila (in produzione le risposte sarebbero finte).`);
  }

  if (!val("OPENROUTER_API_KEY")) {
    warnings.push("OPENROUTER_API_KEY non impostata: assistente AI della posta spento (la posta funziona senza smistamento né bozze).");
  }

  if (val("AUTH_RATE_LIMIT_DISABLED") === "1") errors.push("AUTH_RATE_LIMIT_DISABLED=1 è solo per i test e2e: toglilo (limite ai tentativi di login).");

  if (!val("VAPID_PUBLIC_KEY") || !val("VAPID_PRIVATE_KEY")) {
    warnings.push("VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY mancanti: notifiche push disattivate (genera le chiavi in locale con npm run vapid).");
  }
  const nextPub = val("NEXT_PUBLIC_VAPID_PUBLIC_KEY");
  if (nextPub && val("VAPID_PUBLIC_KEY") && nextPub !== val("VAPID_PUBLIC_KEY")) {
    warnings.push("NEXT_PUBLIC_VAPID_PUBLIC_KEY diversa da VAPID_PUBLIC_KEY: vale VAPID_PUBLIC_KEY; allinea o togli NEXT_PUBLIC_VAPID_PUBLIC_KEY.");
  }

  if (!val("GOOGLE_PLACES_API_KEY")) {
    warnings.push("GOOGLE_PLACES_API_KEY non impostata: autocompletamento indirizzi spento (gli indirizzi si scrivono a mano).");
  }
  if (val("NEXT_PUBLIC_GOOGLE_PLACES_API_KEY")) {
    errors.push("NEXT_PUBLIC_GOOGLE_PLACES_API_KEY va tolta: la chiave Google resta sul server, usa solo GOOGLE_PLACES_API_KEY.");
  }

  // Google Calendar sync: both or neither. Only one of the two can never work, so that is an error.
  const gId = val("GOOGLE_CALENDAR_CLIENT_ID");
  const gSecret = val("GOOGLE_CALENDAR_CLIENT_SECRET");
  if (gId && !gSecret) errors.push("GOOGLE_CALENDAR_CLIENT_ID impostato ma GOOGLE_CALENDAR_CLIENT_SECRET manca: Google Calendar non funzionerebbe. Imposta entrambe o nessuna.");
  else if (!gId && gSecret) errors.push("GOOGLE_CALENDAR_CLIENT_SECRET impostato ma GOOGLE_CALENDAR_CLIENT_ID manca: Google Calendar non funzionerebbe. Imposta entrambe o nessuna.");
  else if (!gId && !gSecret) {
    warnings.push("GOOGLE_CALENDAR_CLIENT_ID/GOOGLE_CALENDAR_CLIENT_SECRET mancanti: sincronizzazione con Google Calendar disattivata (configurazione in docs/deploy.md).");
  }

  if (val("MAIL_TRANSPORT") === "outbox") {
    warnings.push("MAIL_TRANSPORT=outbox: le email ai clienti NON partono, finiscono in DATA_DIR/outbox. Toglila e configura SMTP_HOST.");
  } else if (!val("SMTP_HOST")) {
    warnings.push("SMTP_HOST non impostato: le email ai clienti non partono e il progetto mostra «errore» (attivazione SMTP in docs/deploy.md).");
  } else if (!val("MAIL_FROM")) {
    warnings.push("MAIL_FROM non impostato: il mittente sarà SMTP_USER.");
  }

  const auth = val("BETTER_AUTH_URL");
  const base = val("PUBLIC_BASE_URL");
  try {
    if (auth && base && new URL(auth).origin !== new URL(base).origin) {
      warnings.push("BETTER_AUTH_URL e PUBLIC_BASE_URL hanno origini diverse: di solito sono lo stesso indirizzo https del CRM.");
    }
  } catch {
    // invalid URLs are already errors from productionEnvErrors
  }
  return { errors, warnings };
}
