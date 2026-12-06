#!/usr/bin/env node
// Backup and restore of the CRM data (database + uploads). Plain Node >= 22: node:sqlite and the
// system `tar`, no npm dependency, no sqlite3 CLI. Shipped in the release as scripts/backup.mjs.
//
// On the server, from the app folder (see docs/deploy.md):
//   node --env-file=.env scripts/backup.mjs                      nightly backup + rotation (cron 03:15)
//   node --env-file=.env scripts/backup.mjs --restore 2026-12-03  restore that day (CRM stopped!)
//   node --env-file=.env scripts/backup.mjs --restore latest      restore the newest backup
//   node --env-file=.env scripts/backup.mjs --snapshot <file> [--if-exists]
//                                       database copy only (deploy.sh, before the new code migrates;
//                                       --if-exists: no database yet is not an error, first deploy)
//
// Environment: DATA_DIR (required: the folder holding crm.sqlite and uploads/),
// BACKUP_DIR (default ~/backups), PORT (restore refuses while the CRM answers on it).
//
// Files in BACKUP_DIR: crm-YYYY-MM-DD.sqlite (VACUUM INTO, integrity-checked) and
// uploads-YYYY-MM-DD.tar.gz (dates in Europe/Rome). Rotation: the 7 most recent days, plus the
// 4 most recent Sundays older than those 7 (at most 11 of each kind, about 5 weeks back).
// Every run prints exactly one line ([backup] ... / [restore] ...), errors included, so the cron
// log stays one line per night.
import { spawnSync } from "node:child_process";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const DAILY_KEEP = 7;
export const SUNDAY_KEEP = 4;

const NAME_RE = /^(crm|uploads)-(\d{4}-\d{2}-\d{2})\.(sqlite|tar\.gz)$/;

/** YYYY-MM-DD of `now` in Europe/Rome (the date in the backup file names). */
export function romeDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

/** True when the YYYY-MM-DD date is a Sunday. */
export function isSunday(date) {
  return new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
}

/**
 * Backup file name → its date, or null for any other file (never touched by the rotation).
 * Only the two exact pairs are recognised: crm-<date>.sqlite and uploads-<date>.tar.gz.
 * @param {string} name
 * @returns {string | null}
 */
export function backupDate(name) {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const ok = (m[1] === "crm" && m[3] === "sqlite") || (m[1] === "uploads" && m[3] === "tar.gz");
  return ok ? m[2] : null;
}

/**
 * Dates to keep: the `daily` most recent dates, plus the `sundays` most recent Sundays among the
 * older dates. Input order and duplicates do not matter.
 * @param {string[]} dates
 * @returns {Set<string>}
 */
export function datesToKeep(dates, daily = DAILY_KEEP, sundays = SUNDAY_KEEP) {
  const sorted = [...new Set(dates)].sort().reverse(); // ISO dates sort as strings, newest first
  const keep = new Set(sorted.slice(0, daily));
  const olderSundays = sorted.slice(daily).filter(isSunday).slice(0, sundays);
  for (const d of olderSundays) keep.add(d);
  return keep;
}

/**
 * Rotation plan for the file names in the backup folder: which backup files go. Files that are
 * not backups (logs, snapshots, anything else) are never in `remove`.
 * @param {string[]} names
 * @returns {{ keep: string[]; remove: string[] }}
 */
export function planRotation(names, daily = DAILY_KEEP, sundays = SUNDAY_KEEP) {
  const backups = names.filter((n) => backupDate(n) !== null);
  const keepDates = datesToKeep(backups.map((n) => /** @type {string} */ (backupDate(n))), daily, sundays);
  const keep = [];
  const remove = [];
  for (const n of backups) (keepDates.has(/** @type {string} */ (backupDate(n))) ? keep : remove).push(n);
  return { keep: keep.sort(), remove: remove.sort() };
}

function size(file) {
  const b = statSync(file).size;
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 ** 2).toFixed(1)} MB`;
}

/** PRAGMA integrity_check of a database file: "ok" or the first problem. */
export function integrity(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = /** @type {Record<string, unknown>} */ (db.prepare("PRAGMA integrity_check").get());
    return String(Object.values(row)[0]);
  } finally {
    db.close();
  }
}

/** Consistent copy of the live database (WAL included) with VACUUM INTO, then integrity check. */
export function snapshotDb(dbFile, target) {
  if (!existsSync(dbFile)) throw new Error(`database non trovato: ${dbFile}`);
  mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(dbFile);
  try {
    db.exec("PRAGMA busy_timeout=10000");
    db.prepare("VACUUM INTO ?").run(tmp); // the target must not exist: hence the temporary name
  } finally {
    db.close();
  }
  const check = integrity(tmp);
  if (check !== "ok") {
    rmSync(tmp, { force: true });
    throw new Error(`copia del database non integra: ${check}`);
  }
  renameSync(tmp, target);
}

/** Runs tar in `cwd` with the archive on stdin/stdout (no paths for tar to misread, e.g. C:\ on Windows). */
function tar(args, cwd, archive, mode) {
  const fd = openSync(archive, mode);
  try {
    const stdio = mode === "w" ? ["ignore", fd, "pipe"] : [fd, "ignore", "pipe"];
    const r = spawnSync("tar", args, { cwd, stdio });
    if (r.error) throw new Error(`tar non disponibile: ${r.error.message}`);
    // GNU tar exits 1 when a file changed while it was read (an upload in progress): the archive is usable
    if (r.status !== 0 && !(mode === "w" && r.status === 1)) {
      throw new Error(`tar ${args.join(" ")} uscito con ${r.status}: ${String(r.stderr).trim().split("\n")[0]}`);
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * Nightly backup: database snapshot, uploads archive, rotation. Returns the log line.
 * @param {{ dataDir: string; backupDir: string; now?: Date }} opts
 */
export function runBackup({ dataDir, backupDir, now = new Date() }) {
  const date = romeDate(now);
  mkdirSync(backupDir, { recursive: true });
  const dbOut = path.join(backupDir, `crm-${date}.sqlite`);
  snapshotDb(path.join(dataDir, "crm.sqlite"), dbOut);

  let uploads = "nessuno";
  if (existsSync(path.join(dataDir, "uploads"))) {
    const out = path.join(backupDir, `uploads-${date}.tar.gz`);
    const tmp = `${out}.tmp-${process.pid}`;
    tar(["-czf", "-", "uploads"], dataDir, tmp, "w");
    renameSync(tmp, out);
    uploads = `${path.basename(out)} (${size(out)})`;
  }

  const plan = planRotation(readdirSync(backupDir));
  for (const n of plan.remove) rmSync(path.join(backupDir, n), { force: true });
  return `[backup] ${new Date(now).toISOString()} ok db=${path.basename(dbOut)} (${size(dbOut)}, integrità ok) uploads=${uploads} conservati=${plan.keep.length} rimossi=${plan.remove.length}`;
}

/** Newest backup date in the folder, or null. */
export function latestBackup(backupDir) {
  const dates = readdirSync(backupDir)
    .filter((n) => n.startsWith("crm-"))
    .map(backupDate)
    .filter(Boolean)
    .sort();
  return dates.at(-1) ?? null;
}

/** True when something answers on the CRM healthz (the app must be stopped before a restore). */
async function crmIsRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/healthz`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Restore of one day: the current database (with its -wal/-shm) and uploads are moved aside into
 * DATA_DIR/pre-restore-<timestamp>/ (nothing is deleted), then the backup is copied in.
 * @param {{ dataDir: string; backupDir: string; date: string; now?: Date }} opts
 */
export function runRestore({ dataDir, backupDir, date, now = new Date() }) {
  const dbBackup = path.join(backupDir, `crm-${date}.sqlite`);
  if (!existsSync(dbBackup)) throw new Error(`backup non trovato: ${dbBackup}`);
  const check = integrity(dbBackup);
  if (check !== "ok") throw new Error(`backup ${path.basename(dbBackup)} non integro: ${check}`);
  const uploadsBackup = path.join(backupDir, `uploads-${date}.tar.gz`);

  mkdirSync(dataDir, { recursive: true });
  const aside = path.join(dataDir, `pre-restore-${new Date(now).toISOString().replace(/[:.]/g, "-")}`);
  const present = ["crm.sqlite", "crm.sqlite-wal", "crm.sqlite-shm", "uploads"].filter((n) => existsSync(path.join(dataDir, n)));
  if (present.length) mkdirSync(aside);
  for (const n of present) renameSync(path.join(dataDir, n), path.join(aside, n));
  copyFileSync(dbBackup, path.join(dataDir, "crm.sqlite"));
  let uploads = "nessun archivio uploads per questa data";
  if (existsSync(uploadsBackup)) {
    tar(["-xzf", "-"], dataDir, uploadsBackup, "r");
    uploads = `uploads da ${path.basename(uploadsBackup)}`;
  }
  return `[restore] ${new Date(now).toISOString()} ok db da ${path.basename(dbBackup)}, ${uploads}; ${present.length ? `dati precedenti spostati in ${aside}` : "nessun dato precedente"}. Ora: pm2 start inkarma-crm`;
}

async function main(argv) {
  const dataDirRaw = process.env.DATA_DIR?.trim();
  if (!dataDirRaw) throw new Error("DATA_DIR non impostata (lancia con node --env-file=.env dalla cartella dell'app)");
  const dataDir = path.resolve(dataDirRaw);
  const backupDir = path.resolve(process.env.BACKUP_DIR?.trim() || path.join(os.homedir(), "backups"));

  const ifExists = argv.includes("--if-exists");
  argv = argv.filter((a) => a !== "--if-exists");
  const i = argv.findIndex((a) => a === "--restore" || a === "--snapshot");
  if (i === -1) {
    if (argv.length) throw new Error(`argomento sconosciuto: ${argv[0]}`);
    return runBackup({ dataDir, backupDir });
  }
  const value = argv[i + 1];
  if (!value) throw new Error(`${argv[i]} richiede un valore`);
  if (argv[i] === "--snapshot") {
    const target = path.resolve(value);
    const dbFile = path.join(dataDir, "crm.sqlite");
    if (ifExists && !existsSync(dbFile)) return `[backup] ${new Date().toISOString()} nessun database in ${dataDir}: snapshot non necessario`;
    snapshotDb(dbFile, target);
    return `[backup] ${new Date().toISOString()} ok snapshot=${target} (${size(target)})`;
  }
  const date = value === "latest" ? latestBackup(backupDir) : value;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`data non valida: ${value} (usa YYYY-MM-DD o latest)`);
  const port = process.env.PORT?.trim() || "3000";
  if (await crmIsRunning(port)) {
    throw new Error(`il CRM risponde sulla porta ${port}: fermalo prima del ripristino (pm2 stop inkarma-crm)`);
  }
  return runRestore({ dataDir, backupDir, date });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const restore = process.argv.includes("--restore");
  main(process.argv.slice(2)).then(
    (line) => console.log(line),
    (err) => {
      console.error(`[${restore ? "restore" : "backup"}] ${new Date().toISOString()} ERRORE: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    },
  );
}
