import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DEPLOY_ENV_KEYS, deployEnvReport } from "@/lib/deploy-env";

const root = mkdtempSync(path.join(os.tmpdir(), "crm-deploy-env-"));
const appDir = path.join(root, "htdocs", "crm.example.it");
const dataDir = path.join(root, "crm-data");
mkdirSync(appDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

const good = {
  DATA_DIR: dataDir,
  BETTER_AUTH_SECRET: "x".repeat(40),
  BETTER_AUTH_URL: "https://crm.example.it",
  PUBLIC_BASE_URL: "https://crm.example.it",
  SECRETS_KEY: Buffer.alloc(32, 1).toString("base64"),
  PORT: "3048",
  VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  SMTP_HOST: "smtp.example.it",
  MAIL_FROM: "CRM <crm@example.it>",
  GOOGLE_PLACES_API_KEY: "places-key",
  GOOGLE_CALENDAR_CLIENT_ID: "id.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "gcal-secret",
  OPENROUTER_API_KEY: "openrouter-key",
  API_KEY_PEPPER: Buffer.alloc(32, 9).toString("base64"),
};
const opts = { appDir, envMode: 0o100600, platform: "linux" as const };

describe("deployEnvReport", () => {
  it("accepts a complete production .env", () => {
    expect(deployEnvReport(good, opts)).toEqual({ errors: [], warnings: [] });
  });

  it("warns without the Places key and refuses it as a NEXT_PUBLIC_ variable", () => {
    expect(deployEnvReport({ ...good, GOOGLE_PLACES_API_KEY: "" }, opts).warnings.join()).toMatch(/autocompletamento indirizzi spento/);
    expect(deployEnvReport({ ...good, NEXT_PUBLIC_GOOGLE_PLACES_API_KEY: "k" }, opts).errors.join()).toMatch(/NEXT_PUBLIC_GOOGLE_PLACES_API_KEY/);
  });

  it("knows every Places variable", () => {
    for (const k of ["PLACES_TRANSPORT", "GOOGLE_PLACES_API_KEY"]) {
      expect(DEPLOY_ENV_KEYS).toContain(k);
    }
  });

  it("Google Calendar: warns when both variables are missing, refuses only one of them, knows both keys", () => {
    const noGoogle = { ...good, GOOGLE_CALENDAR_CLIENT_ID: "", GOOGLE_CALENDAR_CLIENT_SECRET: "" };
    const r = deployEnvReport(noGoogle, opts);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toMatch(/sincronizzazione con Google Calendar disattivata/);
    expect(deployEnvReport({ ...good, GOOGLE_CALENDAR_CLIENT_SECRET: "" }, opts).errors.join()).toMatch(/CLIENT_SECRET manca/);
    expect(deployEnvReport({ ...good, GOOGLE_CALENDAR_CLIENT_ID: " " }, opts).errors.join()).toMatch(/CLIENT_ID manca/);
    // the message never carries the value
    expect(JSON.stringify(deployEnvReport({ ...good, GOOGLE_CALENDAR_CLIENT_ID: "" }, opts))).not.toContain("gcal-secret");
    for (const k of ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET"]) expect(DEPLOY_ENV_KEYS).toContain(k);
  });

  it("mail assistant: warns without the OpenRouter key, refuses the fake transports, knows the keys", () => {
    const r = deployEnvReport({ ...good, OPENROUTER_API_KEY: "" }, opts);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toMatch(/assistente AI della posta spento/);
    for (const k of ["OPENROUTER_TRANSPORT", "MAIL_IMAP_TRANSPORT"]) {
      expect(deployEnvReport({ ...good, [k]: "fake" }, opts).errors.join()).toContain(`${k}=fake`);
    }
    for (const k of ["OPENROUTER_API_KEY", "OPENROUTER_TRANSPORT", "MAIL_IMAP_TRANSPORT", "MAIL_SYNC"]) {
      expect(DEPLOY_ENV_KEYS).toContain(k);
    }
  });

  it("refuses a missing .env without looking further", () => {
    const r = deployEnvReport({}, { ...opts, envMode: null });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/\.env non trovato/);
  });

  it("refuses a .env readable by group or others (Linux), not on Windows", () => {
    expect(deployEnvReport(good, { ...opts, envMode: 0o100644 }).errors.join()).toMatch(/chmod 600/);
    expect(deployEnvReport(good, { ...opts, envMode: 0o100640 }).errors.join()).toMatch(/permessi 640/);
    expect(deployEnvReport(good, { ...opts, envMode: 0o100666, platform: "win32" }).errors).toEqual([]);
  });

  it("includes the start-up checks (https URLs, secrets)", () => {
    const r = deployEnvReport({ ...good, BETTER_AUTH_URL: "http://crm.example.it", SECRETS_KEY: "short" }, opts);
    expect(r.errors.some((e) => e.startsWith("BETTER_AUTH_URL"))).toBe(true);
    expect(r.errors.some((e) => e.startsWith("SECRETS_KEY"))).toBe(true);
  });

  it("requires a valid PORT", () => {
    expect(deployEnvReport({ ...good, PORT: "" }, opts).errors.join()).toMatch(/PORT non impostata/);
    expect(deployEnvReport({ ...good, PORT: "80a" }, opts).errors.join()).toMatch(/PORT non valida/);
  });

  it("refuses DATA_DIR inside the app folder (absolute or relative)", () => {
    const inside = path.join(appDir, "data");
    mkdirSync(inside, { recursive: true });
    expect(deployEnvReport({ ...good, DATA_DIR: inside }, opts).errors.join()).toMatch(/DATA_DIR è dentro/);
    expect(deployEnvReport({ ...good, DATA_DIR: appDir }, opts).errors.join()).toMatch(/DATA_DIR è dentro/);
    // a sibling whose name starts like the app folder is outside
    const sibling = `${appDir}-data`;
    mkdirSync(sibling, { recursive: true });
    expect(deployEnvReport({ ...good, DATA_DIR: sibling }, opts).errors).toEqual([]);
  });

  it("refuses the e2e rate-limit switch", () => {
    expect(deployEnvReport({ ...good, AUTH_RATE_LIMIT_DISABLED: "1" }, opts).errors.join()).toMatch(/AUTH_RATE_LIMIT_DISABLED/);
  });

  it("refuses the fake places transport (error, not warning)", () => {
    const r = deployEnvReport({ ...good, PLACES_TRANSPORT: "fake" }, opts);
    expect(r.errors.join()).toMatch(/PLACES_TRANSPORT=fake/);
    expect(deployEnvReport({ ...good, PLACES_TRANSPORT: "" }, opts).errors).toEqual([]);
  });

  it("refuses the fake ticket DNS check (error, not warning)", () => {
    const r = deployEnvReport({ ...good, TICKET_DNS: "fake" }, opts);
    expect(r.errors.join()).toMatch(/TICKET_DNS=fake/);
    expect(deployEnvReport({ ...good, TICKET_DNS: "" }, opts).errors).toEqual([]);
  });

  it("API_KEY_PEPPER: required (32 bytes, base64 or hex) unless API_DISABLED=1", () => {
    const without = { ...good, API_KEY_PEPPER: "" };
    expect(deployEnvReport(without, opts).errors.join()).toMatch(/API_KEY_PEPPER non impostata/);
    expect(deployEnvReport({ ...without, API_DISABLED: "1" }, opts).errors).toEqual([]);
    expect(deployEnvReport({ ...without, API_DISABLED: "0" }, opts).errors.join()).toMatch(/API_KEY_PEPPER non impostata/);
    expect(deployEnvReport({ ...good, API_KEY_PEPPER: "c2hvcnQ=" }, opts).errors.join()).toMatch(/API_KEY_PEPPER non valida/);
    expect(deployEnvReport({ ...good, API_KEY_PEPPER: "not base64 !!" }, opts).errors.join()).toMatch(/API_KEY_PEPPER non valida/);
    expect(deployEnvReport({ ...good, API_KEY_PEPPER: Buffer.alloc(32, 3).toString("hex") }, opts).errors).toEqual([]);
    expect(deployEnvReport({ ...good, API_KEY_PEPPER: Buffer.alloc(48, 3).toString("base64") }, opts).errors).toEqual([]);
    expect(deployEnvReport(good, opts).errors.join()).not.toContain(good.API_KEY_PEPPER); // messages never carry values
    for (const k of ["API_KEY_PEPPER", "API_DISABLED"]) expect(DEPLOY_ENV_KEYS).toContain(k);
  });

  it("warns, without failing, when push or email will be off", () => {
    const noPush = deployEnvReport({ ...good, VAPID_PRIVATE_KEY: "" }, opts);
    expect(noPush.errors).toEqual([]);
    expect(noPush.warnings.join()).toMatch(/push disattivate/);
    expect(deployEnvReport({ ...good, SMTP_HOST: "" }, opts).warnings.join()).toMatch(/SMTP_HOST non impostato/);
    expect(deployEnvReport({ ...good, MAIL_TRANSPORT: "outbox" }, opts).warnings.join()).toMatch(/NON partono/);
    expect(deployEnvReport({ ...good, NEXT_PUBLIC_VAPID_PUBLIC_KEY: "other" }, opts).warnings.join()).toMatch(/NEXT_PUBLIC_VAPID_PUBLIC_KEY diversa/);
    expect(deployEnvReport({ ...good, PUBLIC_BASE_URL: "https://altro.example.it" }, opts).warnings.join()).toMatch(/origini diverse/);
  });

  it("never echoes secret values", () => {
    const secret = "S3cr3t-value-that-must-not-leak";
    const r = deployEnvReport({ ...good, BETTER_AUTH_SECRET: secret.slice(0, 10), SMTP_HOST: "", MAIL_TRANSPORT: "outbox" }, opts);
    expect([...r.errors, ...r.warnings].join("\n")).not.toContain(secret.slice(0, 10));
  });
});
