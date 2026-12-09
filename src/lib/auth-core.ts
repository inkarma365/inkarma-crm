import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { admin } from "better-auth/plugins";
import { eq } from "drizzle-orm";
// Explicit .ts extensions: this module is also loaded by scripts/create-user.ts
// under `node --experimental-strip-types`, which has no alias/extension resolution.
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { TRUSTED_IP_HEADER } from "./client-ip.ts";

/** Builds the Better Auth instance. `extraPlugins` go last (e.g. nextCookies). */
export function createAuth(db: Db, extraPlugins: BetterAuthPlugin[] = []) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    // Built-in rate limiting stays on; only the e2e suite (many fast logins) turns it off.
    ...(process.env.AUTH_RATE_LIMIT_DISABLED === "1" && {
      rateLimit: { enabled: false },
    }),
    // Rate-limit keys and session IPs come from the header src/proxy.ts computes with clientIp (one
    // trusted source, see TRUSTED_PROXY_HOPS) and always overwrites: the default x-forwarded-for is
    // client-controlled behind a proxy that appends to it.
    advanced: { ipAddress: { ipAddressHeaders: [TRUSTED_IP_HEADER] } },
    emailAndPassword: { enabled: true, disableSignUp: true },
    user: {
      additionalFields: {
        notifyPush: { type: "boolean", defaultValue: true, input: true },
        notifyEmail: { type: "boolean", defaultValue: true, input: true },
        locale: { type: "string", defaultValue: "it", input: false },
        icalToken: { type: "string", required: false, input: false },
      },
    },
    // A service account (external API) never signs in: no session is ever created for it, whatever
    // the way in (it has no password row either; this is the second lock).
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const row = db.select({ isService: schema.user.isService }).from(schema.user).where(eq(schema.user.id, session.userId)).get();
            if (row?.isService) return false;
          },
        },
      },
    },
    plugins: [admin({ defaultRole: "user" }), ...extraPlugins],
  });
}

export type Auth = ReturnType<typeof createAuth>;
