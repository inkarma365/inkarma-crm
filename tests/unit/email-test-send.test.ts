import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { sendTestEmail, previewEmail, resetTestSendLimits, TEST_RATE_LIMITED, TEST_SEND_LIMIT, TEST_SEND_WINDOW_MS } from "@/server/email/test-send";
import { SMTP_MISSING } from "@/server/mailer";

let db: Db;
const admin = { id: "admin1", email: "admin@example.com" };

vi.mock("@/lib/session", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/db/client", async (orig) => ({ ...(await orig<typeof import("@/db/client")>()), getDb: () => db }));
const deps = testDeps({ baseUrl: "https://crm.example.it" });
vi.mock("@/server/deps", async (orig) => ({ ...(await orig<typeof import("@/server/deps")>()), getDeps: () => deps.deps }));

beforeEach(() => {
  db = createTestDb();
  resetTestSendLimits();
  deps.sent.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("previewEmail", () => {
  it("renders subject, html and text of a kind and refuses an unknown one", () => {
    const mail = previewEmail(db, "online", "https://crm.example.it");
    expect(mail.subject).toContain("è online!");
    expect(mail.html).toContain("Segui il progetto");
    expect(mail.text).toContain("https://crm.example.it/s/esempio");
    expect(() => previewEmail(db, "pratica_x", "https://crm.example.it")).toThrow("Email non trovata");
  });
});

describe("sendTestEmail", () => {
  it("sends to the logged-in user with the [Prova] prefix, html and text, and the unsaved draft", async () => {
    const r = await sendTestEmail(db, deps.deps, { key: "in_revisione", draft: { subject: "Bozza {{codice}}", body: "Testo nuovo" }, user: admin });
    expect(r).toEqual({ to: "admin@example.com" });
    expect(deps.sent).toHaveLength(1);
    expect(deps.sent[0].to).toBe("admin@example.com");
    expect(deps.sent[0].subject).toBe("[Prova] Bozza WEB-2026-0001");
    expect(deps.sent[0].text).toContain("Testo nuovo");
    expect(deps.sent[0].html).toContain("Testo nuovo");
    expect(deps.sent[0].bcc).toBeUndefined();
  });

  it("needs an email address on the account", async () => {
    await expect(sendTestEmail(db, deps.deps, { key: "brief", user: { id: "u", email: " " } })).rejects.toThrow("Aggiungi un indirizzo email");
    expect(deps.sent).toHaveLength(0);
  });

  it("allows 10 sends per user in 10 minutes, then says so; other users and later windows are free", async () => {
    for (let i = 0; i < TEST_SEND_LIMIT; i++) await sendTestEmail(db, deps.deps, { key: "brief", user: admin });
    await expect(sendTestEmail(db, deps.deps, { key: "brief", user: admin })).rejects.toThrow(TEST_RATE_LIMITED);
    expect(deps.sent).toHaveLength(TEST_SEND_LIMIT);
    await sendTestEmail(db, deps.deps, { key: "brief", user: { id: "admin2", email: "b@example.com" } });
    const later = testDeps({ now: () => new Date(deps.deps.now().getTime() + TEST_SEND_WINDOW_MS + 1) });
    await sendTestEmail(db, later.deps, { key: "brief", user: admin });
    expect(later.sent).toHaveLength(1);
  });

  it("a mailer failure is a clear Italian error; a missing SMTP is reported as such", async () => {
    const failing = testDeps({ mailer: { send: async () => { throw new Error("boom"); } } });
    await expect(sendTestEmail(db, failing.deps, { key: "brief", user: admin })).rejects.toThrow("Invio della prova non riuscito");
    const missing = testDeps({ mailer: { send: async () => { throw new Error(SMTP_MISSING); } } });
    await expect(sendTestEmail(db, missing.deps, { key: "brief", user: admin })).rejects.toThrow(SMTP_MISSING);
  });
});

describe("email actions", () => {
  it("refuse a non-admin before doing anything", async () => {
    const { requireAdmin } = await import("@/lib/session");
    vi.mocked(requireAdmin).mockRejectedValue(new Error("FORBIDDEN"));
    const { previewEmailAction, sendTestEmailAction } = await import("@/app/(app)/impostazioni/messaggi/actions");
    await expect(sendTestEmailAction("brief")).rejects.toThrow("FORBIDDEN");
    await expect(previewEmailAction("brief")).rejects.toThrow("FORBIDDEN");
    expect(deps.sent).toHaveLength(0);
  });

  it("an admin gets the preview and the test; a bad draft or kind is an error result", async () => {
    const { requireAdmin } = await import("@/lib/session");
    vi.mocked(requireAdmin).mockResolvedValue({ ...admin, name: "Admin", role: "admin", locale: "it" });
    const { previewEmailAction, sendTestEmailAction } = await import("@/app/(app)/impostazioni/messaggi/actions");
    const p = await previewEmailAction("quote", { body: "Solo {{importo}}" });
    expect(p).toMatchObject({ ok: true, subject: expect.stringContaining("Proposta per") });
    expect(p.ok && p.text).toContain("Solo 2.400,00");
    expect(await sendTestEmailAction("sign")).toEqual({ ok: true, to: "admin@example.com" });
    expect(deps.sent[0].subject).toMatch(/^\[Prova\] Firma la scheda progetto/);
    expect(await previewEmailAction("nope")).toEqual({ ok: false, error: "Email non trovata" });
    expect(await previewEmailAction("brief", { body: "x".repeat(6000) })).toMatchObject({ ok: false });
    expect(await sendTestEmailAction("brief", { subject: 5 })).toMatchObject({ ok: false });
  });
});
