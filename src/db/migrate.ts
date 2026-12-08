import path from "node:path";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import type { Db } from "./client";

type FkRow = { table: string; rowid: number | null; parent: string; fkid: number };

const fkKey = (r: FkRow) => `${r.table}|${r.rowid}|${r.parent}|${r.fkid}`;

/**
 * Applies the pending migrations. `PRAGMA foreign_keys` is a no-op inside a transaction (the
 * migrator runs them all in one), so it is switched off here, around the whole run: that is what
 * lets the SQLite table rebuilds (`__new_x`, drop, rename) keep every row and child reference.
 * The previous setting is restored afterwards. Violations that predate the run are tolerated (a
 * start must not fail on old data), but any violation the migrations introduce makes this throw.
 */
export function runMigrations(db: Db, folder = path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle")): void {
  const client = db.$client;
  const check = () => client.prepare("PRAGMA foreign_key_check").all() as FkRow[];
  const previous = (client.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys;
  const baseline = new Set(check().map(fkKey));
  client.exec("PRAGMA foreign_keys=OFF");
  let introduced: FkRow[];
  try {
    migrate(db, { migrationsFolder: folder });
    introduced = check().filter((r) => !baseline.has(fkKey(r)));
  } finally {
    client.exec(`PRAGMA foreign_keys=${previous ? "ON" : "OFF"}`);
  }
  if (introduced.length > 0) {
    throw new Error(`[migrate] le migrazioni hanno lasciato ${introduced.length} riferimenti non validi: ${JSON.stringify(introduced.slice(0, 5))}`);
  }
}
