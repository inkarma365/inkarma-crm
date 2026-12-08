import path from "node:path";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import type { Db } from "./client";

type FkRow = { table: string; rowid: number | null; parent: string; fkid: number };

// `fkid` is left out on purpose: it is the position of the constraint in the table and can change in a rebuild
const fkKey = (r: FkRow) => `${r.table}|${r.rowid}|${r.parent}`;

/** The rows of `after` beyond those already in `before`, counted per key (a row can break two keys to one parent). */
function newViolations(before: FkRow[], after: FkRow[]): FkRow[] {
  const known = new Map<string, number>();
  for (const r of before) known.set(fkKey(r), (known.get(fkKey(r)) ?? 0) + 1);
  return after.filter((r) => {
    const left = known.get(fkKey(r)) ?? 0;
    known.set(fkKey(r), left - 1);
    return left <= 0;
  });
}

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
  const baseline = check();
  client.exec("PRAGMA foreign_keys=OFF");
  let introduced: FkRow[];
  try {
    migrate(db, { migrationsFolder: folder });
    introduced = newViolations(baseline, check());
  } finally {
    client.exec(`PRAGMA foreign_keys=${previous ? "ON" : "OFF"}`);
  }
  if (introduced.length > 0) {
    throw new Error(`[migrate] le migrazioni hanno lasciato ${introduced.length} riferimenti non validi: ${JSON.stringify(introduced.slice(0, 5))}`);
  }
}
