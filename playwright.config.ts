import { generateKeyPairSync } from "node:crypto";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/** Throwaway VAPID key pair for this run (P-256, base64url like `npm run vapid`): never a real secret. */
function testVapidKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ format: "jwk" });
  const priv = privateKey.export({ format: "jwk" });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, "base64url"), Buffer.from(pub.y!, "base64url")]);
  return { publicKey: raw.toString("base64url"), privateKey: priv.d! };
}
const vapid = testVapidKeys();

const PORT = Number(process.env.E2E_PORT || 3100); // E2E_PORT: a second checkout can run the suite alongside
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 1,
  timeout: 60_000, // WebKit emulation on slow machines can take >10s to hydrate
  // The service worker is tested in pwa.spec.ts only (it opts back in): elsewhere it would add a
  // registration + ~45 precache downloads per test context and route every GET through the SW.
  use: { baseURL, serviceWorkers: "block" },
  projects: [
    { name: "mobile", use: { ...devices["iPhone 13"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `node tests/e2e/wipe-data.mjs && npm run build && npm run start -- -p ${PORT}`,
    url: baseURL,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      MONITOR_WORKER: "off",
      DOMAIN_LOOKUP: "off",
      DATA_DIR: path.resolve(process.cwd(), ".e2e-data"),
      AUTH_RATE_LIMIT_DISABLED: "1",
      MAIL_TRANSPORT: "outbox",
      MAIL_IMAP_TRANSPORT: "fake", // in-memory mailboxes from tests/fixtures/mail, never a real server
      OPENROUTER_TRANSPORT: "fake", // canned triage and drafts, never OpenRouter
      OPENROUTER_API_KEY: "",
      TICKET_DNS: "fake", // the support form never queries real DNS; only *.invalid is refused
      PLACES_TRANSPORT: "fake", // canned address suggestions, never Google
      GOOGLE_PLACES_API_KEY: "",
      BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000",
      BETTER_AUTH_URL: baseURL,
      PUBLIC_BASE_URL: baseURL,
      SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"), // test-only key
      API_KEY_PEPPER: Buffer.alloc(32, 9).toString("base64"), // test-only pepper of the external API keys
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: vapid.publicKey,
    },
  },
});
