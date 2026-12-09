// Usage: npm run user:create -- --email a@b.it --name "Nome" --password "..." --role admin|user [--locale it|hr]
// Runs on Node >= 22.18 (native type stripping); honours DATA_DIR and runs migrations first.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { createAuth } from "../src/lib/auth-core.ts";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    password: { type: "string" },
    role: { type: "string", default: "user" },
    locale: { type: "string", default: "it" },
  },
});

const { email, name, password, role, locale } = values;
if (!email || !name || !password || (role !== "admin" && role !== "user")) {
  console.error(
    'Uso: npm run user:create -- --email <email> --name <nome> --password <password> --role admin|user [--locale it|hr]',
  );
  process.exit(1);
}
if (locale !== "it" && locale !== "hr") {
  console.error("La lingua deve essere it o hr");
  process.exit(1);
}
if (password.length < 8) {
  console.error("La password deve avere almeno 8 caratteri");
  process.exit(1);
}

const dir = path.resolve(process.env.DATA_DIR ?? "./data");
mkdirSync(dir, { recursive: true });
const db = openDb(path.join(dir, "crm.sqlite"));
runMigrations(db);

const ctx = await createAuth(db).$context;
const normalized = email.toLowerCase();
if (await ctx.internalAdapter.findUserByEmail(normalized)) {
  console.error(`Esiste già un utente con email ${normalized}`);
  process.exit(1);
}
const user = await ctx.internalAdapter.createUser({
  email: normalized,
  name,
  emailVerified: true,
  role,
  locale,
}, { method: "admin" });
await ctx.internalAdapter.linkAccount({
  userId: user.id,
  providerId: "credential",
  accountId: user.id,
  password: await ctx.password.hash(password),
});
console.log(`Utente creato: ${normalized} (${role}, ${locale})`);
