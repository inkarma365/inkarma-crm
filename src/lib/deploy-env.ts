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

/** The variables the CRM reads: scripts/check-env.ts takes these from the process environment too. */
export const DEPLOY_ENV_KEYS = [
  "DATA_DIR", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "SECRETS_KEY", "PUBLIC_BASE_URL", "PORT",
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "SMTP_HOST", "MAIL_FROM",
  "MAIL_TRANSPORT", "TRUSTED_PROXY_HOPS", "AUTH_RATE_LIMIT_DISABLED",
  "GOOGLE_PLACES_API_KEY", "NEXT_PUBLIC_GOOGLE_PLACES_API_KEY", "PLACES_TRANSPORT",
  "MONITOR_WORKER", "DOMAIN_LOOKUP", "FILES_LOCAL_ROOT", "FILES_MAX_UPLOAD_MB",
  "HETZNER_WEBDAV_URL", "HETZNER_WEBDAV_USER", "HETZNER_WEBDAV_PASS", "HETZNER_WEBDAV_ROOT",
] as const;

/**
 * Checks of the server's .env for a deploy (scripts/check-env.ts, run in the app folder before
 * every deploy and by hand). Messages name variables and problems, never values.
 * Errors: everything productionEnvErrors refuses at start-up, plus a missing .env, a .env readable
 * by others, no PORT, DATA_DIR inside the app folder (a deploy replaces that folder) and the
 * test-only switches (AUTH_RATE_LIMIT_DISABLED, fake Places transport). Warnings: features that will be off (push, email) or surprising.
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

  for (const k of ["PLACES_TRANSPORT"]) {
    if (val(k) === "fake") errors.push(`${k}=fake è solo per test ed e2e: toglila (in produzione le risposte sarebbero finte).`);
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
