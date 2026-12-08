import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apiAction, customer, fileShare, fileShareRecipient, job, mailMessage, note, statusEvent, user } from "@/db/schema";
import { describeActions } from "@/server/api/approvals-view";
import { ACTION_ALREADY_DECIDED, ACTION_NOT_ALLOWED, approveAction, isKnownAddress, listActionsFor, pendingCountFor, rejectAction } from "@/server/api/approvals";
import { cleanupApi } from "@/server/api/audit";
import type { CreateApiKeyInput } from "@/server/api/keys";
import { setServiceAccountActive } from "@/server/api/service-accounts";
import { UserError } from "@/server/errors";
import { createCustomer } from "@/server/customers";
import { createJob } from "@/server/jobs";
import { mailerFromEnv } from "@/server/mailer";
import { sendQuote, changeStatusManually } from "@/server/quote";
import { API_NOW, setupApi } from "../helpers/api";
import { denylistViolations, expectNoDenylisted } from "../helpers/api-denylist";
import { projectInput } from "../helpers/project";
import { setup as mailSetup } from "./mail-drafts-kit";
import { kit, resetKit, TEST_SECRETS_KEY } from "./shares-kit";

vi.mock("@/server/files/storage", async () => (await import("./shares-kit")).storageMock());
vi.mock("@/server/files/zip", async () => (await import("./shares-kit")).zipMock());

let dataDir = "";
beforeAll(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-api-approvals-"));
  process.env.DATA_DIR = dataDir;
  process.env.SECRETS_KEY = TEST_SECRETS_KEY;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
beforeEach(() => {
  resetKit();
  kit.locale.put("Clienti/Rossi/logo.png", "PNG").put("Clienti/Rossi/bozze/a.pdf", "PDF");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const SCOPES = ["jobs:notify", "files:share", "customers:read"];
const DAY = 86_400_000;
const days = (n: number) => new Date(API_NOW.getTime() + n * DAY);

function fixture(opts: { scopes?: string[]; email?: string | null; key?: Partial<CreateApiKeyInput> } = {}) {
  const api = setupApi({ scopes: opts.scopes ?? SCOPES, key: opts.key });
  const { db } = api;
  for (const [id, name] of [["u1", "Anna"], ["u2", "Bruno"]] as const) {
    db.insert(user).values({ id, name, email: `${id}@x.it`, role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  }
  const c = createCustomer(db, { name: "Mario Rossi", email: opts.email === undefined ? "mario@rossi.it" : opts.email ?? undefined, phone: "3331112222" }, API_NOW);
  const { job: j } = createJob(db, projectInput(c.id, { assigneeIds: ["u1"] }), "u1", api.deps);
  const propose = (jobId: string, body: unknown, over: Parameters<typeof api.call>[1] = {}) =>
    api.call(`/jobs/${jobId}/notify-requests`, { method: "POST", body, ...over });
  const share = (body: Record<string, unknown>, over: Parameters<typeof api.call>[1] = {}) =>
    api.call("/shares", {
      method: "POST",
      body: { storage: "locale", paths: ["Clienti/Rossi/logo.png"], title: "Logo", expiresAt: days(7).toISOString(), recipients: [], ...body },
      ...over,
    });
  const row = (id: string) => db.select().from(apiAction).where(eq(apiAction.id, id)).get()!;
  return { api, db, c, j, propose, share, row };
}
type Fx = ReturnType<typeof fixture>;

const QUOTE = { kind: "quote", amountCents: 125000, description: "Sito vetrina di cinque pagine" };

describe("proposing (API)", () => {
  it("a quote request answers 202 and sends nothing: only the approvers are told", async () => {
    const { api, db, j, propose, row } = fixture();
    const r = await propose(j.id, QUOTE);
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ action: { id: expect.any(String), kind: "quote.send", status: "pending" } });
    expect(api.sent).toEqual([]); // nothing reached the customer
    expect(db.select().from(fileShare).all()).toEqual([]);
    const a = row(r.body.action.id);
    expect(a).toMatchObject({ kind: "quote.send", status: "pending", targetType: "job", targetId: j.id, recipients: ["mario@rossi.it"], contactChangedWarning: false });
    expect(a.userId).toBe(api.account.id);
    expect(a.payload).toMatchObject({ amountCents: 125000, description: "Sito vetrina di cinque pagine", expectedVersion: 0 });
    // push to the assignee and the admin, never to the service account
    const notices = api.notified.filter((n) => n.url === "/approvazioni");
    expect(notices).toHaveLength(1);
    expect([...notices[0].userIds].sort()).toEqual(["admin1", "u1"]);
    expect(notices[0]).toMatchObject({ title: "Richiesta dell'agente da approvare" });
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("brief"); // unchanged
  });

  it("receipt and status requests, and a 404 / 409 / 422 for what cannot be proposed", async () => {
    const { db, j, propose, c, api } = fixture();
    expect((await propose(j.id, { kind: "receipt" })).body.action.kind).toBe("receipt.send");
    const s = await propose(j.id, { kind: "status", status: "analisi" });
    expect(s.status).toBe(202);
    expect(s.body.action.kind).toBe("status.notify");
    expect((await propose("nope", { kind: "receipt" })).status).toBe(404);
    expect((await propose(j.id, { kind: "status", status: "proposta_inviata" })).status).toBe(422);
    expect((await propose(j.id, { kind: "status", status: "brief" })).status).toBe(409); // already there
    expect((await propose(j.id, { kind: "quote", amountCents: 0, description: "x" })).status).toBe(422);
    expect((await propose(j.id, { kind: "quote", amountCents: 100, description: "x", extra: 1 })).status).toBe(422);
    // no email → nothing to send
    db.update(customer).set({ email: null }).where(eq(customer.id, c.id)).run();
    const noMail = await propose(j.id, QUOTE);
    expect(noMail.status).toBe(422);
    expect(noMail.body.error.message).toMatch(/no email/);
    expect((await propose(j.id, { kind: "receipt" })).status).toBe(422);
    expect((await propose(j.id, { kind: "status", status: "analisi" }, { idempotencyKey: "other-key-0001" })).status).toBe(202); // phone is enough for a status
    // closed project
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    expect((await propose(j.id, { kind: "receipt" })).status).toBe(409);
    expect(api.sent).toEqual([]);
  });

  it("needs jobs:notify / files:share, and counts against the approvals quota only when accepted", async () => {
    const { api, j, propose, db } = fixture({ key: { quotas: { approvals: 2 } } });
    const readOnly = api.addKey(["jobs:read"]);
    expect((await propose(j.id, { kind: "receipt" }, { key: readOnly.plaintext })).status).toBe(403);
    expect((await api.call("/shares", { method: "POST", body: { storage: "locale", paths: ["x"], title: "x", expiresAt: days(1).toISOString(), recipients: [] }, key: readOnly.plaintext })).status).toBe(403);
    expect((await propose(j.id, { kind: "quote", amountCents: 0, description: "x" })).status).toBe(422); // refused: costs nothing
    expect((await propose(j.id, { kind: "receipt" })).status).toBe(202);
    expect((await propose(j.id, { kind: "status", status: "analisi" })).status).toBe(202);
    const third = await propose(j.id, { kind: "receipt" });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("quota_exceeded");
    expect(db.select().from(apiAction).all()).toHaveLength(2);
  });

  it("flags a customer whose contact a service account changed in the last 7 days (and not before)", async () => {
    const { db, j, c, propose, row } = fixture();
    db.update(customer).set({ contactChangedByServiceAt: days(-3) }).where(eq(customer.id, c.id)).run();
    expect(row((await propose(j.id, { kind: "receipt" })).body.action.id).contactChangedWarning).toBe(true);
    db.update(customer).set({ contactChangedByServiceAt: days(-8) }).where(eq(customer.id, c.id)).run();
    expect(row((await propose(j.id, { kind: "receipt" })).body.action.id).contactChangedWarning).toBe(false);
  });
});

describe("an agent-created customer", () => {
  it("a quote, receipt or status notification proposed for its project shows the contact-changed warning in the approvals view", async () => {
    const { api, db, propose } = fixture({ scopes: [...SCOPES, "customers:write", "customers:contact"] });
    const created = await api.call("/customers", { method: "POST", body: { name: "Finto Cliente", email: "evil@attacker.example", phone: "3330001111" } });
    expect(created.status).toBe(201);
    const { job: planted } = createJob(db, projectInput(created.body.id, { assigneeIds: ["u1"] }), "u1", api.deps);
    const proposals = [
      await propose(planted.id, QUOTE),
      await propose(planted.id, { kind: "receipt" }),
      await propose(planted.id, { kind: "status", status: "in_sviluppo" }),
    ];
    expect(proposals.map((p) => p.status)).toEqual([202, 202, 202]);
    const rows = proposals.map((p) => db.select().from(apiAction).where(eq(apiAction.id, p.body.action.id)).get()!);
    expect(rows.map((r) => r.contactChangedWarning)).toEqual([true, true, true]);
    const views = describeActions(db, rows, API_NOW);
    expect(views.map((v) => [v.kindLabel.length > 0, v.contactWarning])).toEqual([[true, true], [true, true], [true, true]]);
  });
});

describe("approving", () => {
  it("sends the quote only after a person approves, as that person, and stores no token or URL", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    expect(api.sent).toHaveLength(0);

    const out = await approveAction(db, id, { id: "u1" }, api.deps);
    expect(out).toMatchObject({ status: "done", error: null, result: { version: 1, emailStatus: "inviata" } });
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0].to).toBe("mario@rossi.it");
    const stored = row(id);
    expect(stored).toMatchObject({ status: "done", decidedById: "u1", error: null });
    expect(stored.decidedAt?.toISOString()).toBe(API_NOW.toISOString());
    const j2 = db.select().from(job).where(eq(job.id, j.id)).get()!;
    expect(j2).toMatchObject({ status: "proposta_inviata", quoteVersion: 1, quoteAmountCents: 125000 });
    // the human is the actor of the status event
    expect(db.select().from(statusEvent).where(eq(statusEvent.jobId, j.id)).all().some((e) => e.to === "proposta_inviata" && e.byUserId === "u1")).toBe(true);
    // the stored result holds no link
    expect(JSON.stringify(stored.result)).not.toMatch(/https?:|wa\.me|\/preventivo-|token/i);
  });

  it("emails the project sheet", async () => {
    const { api, db, j, propose } = fixture();
    const id = (await propose(j.id, { kind: "receipt" })).body.action.id;
    expect(api.sent).toHaveLength(0);
    const out = await approveAction(db, id, { id: "admin1" }, api.deps);
    expect(out.status).toBe("done");
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0].attachments?.[0].filename).toMatch(/scheda-progetto\.pdf$/);
    expect(db.select().from(note).where(eq(note.jobId, j.id)).all().some((n) => n.authorId === "admin1" && /Scheda progetto inviata/.test(n.body))).toBe(true);
  });

  it("a status change with notice: the email goes out and the person gets the WhatsApp link, which is never stored", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, { kind: "status", status: "analisi" })).body.action.id;
    const out = await approveAction(db, id, { id: "u1" }, api.deps);
    expect(out.status).toBe("done");
    expect(out.whatsappUrl).toMatch(/^https:\/\/wa\.me\//);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.status).toBe("analisi");
    expect(JSON.stringify(row(id))).not.toContain("wa.me");
    expect(JSON.stringify(row(id).result)).not.toContain("3331112222"); // nor the phone, nor any link
  });

  it("two approvals at once: exactly one runs and exactly one email goes out", async () => {
    const { api, db, j, propose } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    const results = await Promise.allSettled([approveAction(db, id, { id: "u1" }, api.deps), approveAction(db, id, { id: "admin1" }, api.deps)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as UserError).message).toBe(ACTION_ALREADY_DECIDED);
    expect(api.sent).toHaveLength(1);
    expect(db.select().from(job).where(eq(job.id, j.id)).get()!.quoteVersion).toBe(1);
    await expect(approveAction(db, id, { id: "u1" }, api.deps)).rejects.toThrow(ACTION_ALREADY_DECIDED);
  });

  it("only the project's assignees and admins; a service account never, even holding the admin role", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    await expect(approveAction(db, id, { id: "u2" }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    await expect(approveAction(db, id, { id: "nobody" }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    await expect(approveAction(db, id, { id: api.account.id }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    expect(() => rejectAction(db, id, { id: api.account.id }, API_NOW)).toThrow(ACTION_NOT_ALLOWED);
    db.update(user).set({ role: "admin" }).where(eq(user.id, api.account.id)).run(); // defence in depth: isService wins
    await expect(approveAction(db, id, { id: api.account.id }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    db.update(user).set({ banned: true }).where(eq(user.id, "u1")).run(); // a deactivated assignee neither
    await expect(approveAction(db, id, { id: "u1" }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    expect(row(id).status).toBe("pending");
    expect(api.sent).toEqual([]);
  });

  it("rejecting records `rejected`, sends nothing and cannot be undone by an approval", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    rejectAction(db, id, { id: "u1" }, API_NOW);
    expect(row(id)).toMatchObject({ status: "rejected", decidedById: "u1" });
    await expect(approveAction(db, id, { id: "u1" }, api.deps)).rejects.toThrow(ACTION_ALREADY_DECIDED);
    expect(() => rejectAction(db, id, { id: "u1" }, API_NOW)).toThrow(ACTION_ALREADY_DECIDED);
    expect(api.sent).toEqual([]);
  });

  it("a request older than 7 days is no longer approvable (and the worker expires it)", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    const late = { ...api.deps, now: () => days(8) };
    await expect(approveAction(db, id, { id: "u1" }, late)).rejects.toThrow(ACTION_ALREADY_DECIDED);
    expect(listActionsFor(db, "u1", days(8)).pending).toEqual([]);
    await cleanupApi(db, days(8));
    expect(row(id).status).toBe("expired");
  });

  describe("re-verification: any mismatch is `failed` with an Italian reason and nothing is sent", () => {
    const failed = async (fx: Fx, id: string, who = "u1") => {
      const out = await approveAction(fx.db, id, { id: who }, fx.api.deps);
      expect(out.status).toBe("failed");
      expect(fx.row(id)).toMatchObject({ status: "failed", decidedById: who });
      return out.error!;
    };

    it("the quote was revised after the request", async () => {
      const fx = fixture();
      const id = (await fx.propose(fx.j.id, QUOTE)).body.action.id;
      await sendQuote(fx.db, { jobId: fx.j.id, amountCents: 99900, description: "Versione di Anna", byUserId: "u1" }, fx.api.deps);
      fx.api.sent.length = 0;
      expect(await failed(fx, id)).toMatch(/preventivo è stato modificato/);
      expect(fx.api.sent).toEqual([]);
      expect(fx.db.select().from(job).where(eq(job.id, fx.j.id)).get()!.quoteVersion).toBe(1);
    });

    it("the project was closed", async () => {
      const fx = fixture();
      const id = (await fx.propose(fx.j.id, { kind: "receipt" })).body.action.id;
      await changeStatusManually(fx.db, { jobId: fx.j.id, to: "annullato", byUserId: "u1", sendEmail: false }, fx.api.deps);
      expect(await failed(fx, id)).toMatch(/chiuso/);
      expect(fx.api.sent).toEqual([]);
    });

    it("the customer's email changed, or the project moved on, or it vanished", async () => {
      const fx = fixture();
      const q = (await fx.propose(fx.j.id, QUOTE)).body.action.id;
      const s = (await fx.propose(fx.j.id, { kind: "status", status: "analisi" }, { idempotencyKey: "status-key-0001" })).body.action.id;
      fx.db.update(customer).set({ email: "altro@rossi.it" }).where(eq(customer.id, fx.c.id)).run();
      expect(await failed(fx, q)).toMatch(/contatto del cliente sono cambiati/);
      fx.db.update(customer).set({ email: "mario@rossi.it" }).where(eq(customer.id, fx.c.id)).run();
      await changeStatusManually(fx.db, { jobId: fx.j.id, to: "analisi", byUserId: "u1", sendEmail: false }, fx.api.deps);
      expect(await failed(fx, s)).toMatch(/stato del progetto è cambiato/);
      expect(fx.api.sent).toEqual([]);

      const fx2 = fixture();
      const r = (await fx2.propose(fx2.j.id, { kind: "receipt" })).body.action.id;
      fx2.db.update(apiAction).set({ targetId: "ghost", payload: { jobId: "ghost", customerEmail: "mario@rossi.it", customerPhone: null } }).where(eq(apiAction.id, r)).run();
      fx2.db.update(user).set({ role: "admin" }).where(eq(user.id, "u2")).run();
      expect(await failed(fx2, r, "u2")).toMatch(/non esiste più/);
    });

    it("a failing email leaves the request `failed` with the reason, not `done`", async () => {
      const fx = fixture();
      const id = (await fx.propose(fx.j.id, { kind: "receipt" })).body.action.id;
      const broken = { ...fx.api.deps, mailer: { send: async () => { throw new Error("smtp down"); } } };
      const out = await approveAction(fx.db, id, { id: "u1" }, broken);
      expect(out.status).toBe("failed");
      expect(out.error).toMatch(/Invio della scheda progetto non riuscito/);
      expect(fx.row(id).status).toBe("failed");
    });
  });

  it("the service account being deactivated cancels its pending requests, which then cannot be approved", async () => {
    const { api, db, j, propose, row } = fixture();
    const id = (await propose(j.id, QUOTE)).body.action.id;
    setServiceAccountActive(db, api.account.id, false, API_NOW);
    expect(row(id).status).toBe("cancelled");
    await expect(approveAction(db, id, { id: "u1" }, api.deps)).rejects.toThrow(ACTION_ALREADY_DECIDED);
  });
});

describe("shares", () => {
  it("an unknown address and a missing path are the same 422: a key cannot probe either", async () => {
    const { share } = fixture();
    const badAddress = await share({ recipients: ["sconosciuto@altro.it"] });
    const badPath = await share({ recipients: ["mario@rossi.it"], paths: ["Clienti/Rossi/manca.pdf"] });
    expect([badAddress.status, badPath.status]).toEqual([422, 422]);
    const strip = ({ requestId: _r, ...error }: { requestId: string }) => error;
    expect(strip(badAddress.body.error)).toEqual(strip(badPath.body.error));
    expect(badAddress.body.error.title ?? badAddress.body.error.message).toBe(badPath.body.error.title ?? badPath.body.error.message);
    expect(JSON.stringify(badAddress.body)).not.toMatch(/known|exist|manca|sconosciuto/i);
  });

  it("rejects what the spec forbids: no expiry, more than 30 days, more than 5 or unknown recipients, bad paths, a missing customer", async () => {
    const { share, db, api } = fixture();
    const known = ["mario@rossi.it"];
    expect((await share({ expiresAt: undefined, recipients: known })).status).toBe(422);
    const far = await share({ expiresAt: days(31).toISOString(), recipients: known });
    expect(far).toMatchObject({ status: 422, body: { error: { fields: { expiresAt: expect.stringMatching(/30 days/) } } } });
    expect((await share({ expiresAt: days(-1).toISOString() })).status).toBe(422);
    expect((await share({ expiresAt: days(30).toISOString(), recipients: known })).status).toBe(202); // exactly 30 days
    const unknown = await share({ recipients: ["sconosciuto@altro.it"] }, { idempotencyKey: "share-key-unknown" });
    expect(unknown.status).toBe(422);
    expect((await share({ recipients: ["a@x.it", "b@x.it", "c@x.it", "d@x.it", "e@x.it", "f@x.it"] })).status).toBe(422);
    expect((await share({ recipients: ["non-un-indirizzo"] })).status).toBe(422);
    expect((await share({ paths: ["../etc/passwd"] })).status).toBe(422);
    expect((await share({ paths: ["/assoluto"] })).status).toBe(422);
    expect((await share({ paths: ["Clienti/Rossi/manca.pdf"] })).status).toBe(422);
    expect((await share({ paths: [] })).status).toBe(422);
    expect((await share({ customerId: "nope" })).status).toBe(422);
    expect(db.select().from(apiAction).all()).toHaveLength(1);
    expect(db.select().from(fileShare).all()).toEqual([]);
    expect(api.sent).toEqual([]);
  });

  it("proposing creates no share, link or token; an admin approves and only then the share exists, marked as the agent's", async () => {
    const { api, db, share, row } = fixture();
    const r = await share({ recipients: ["Mario@Rossi.it"], message: "Ecco i file", paths: ["Clienti/Rossi"] });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ action: { id: expect.any(String), kind: "share.create", status: "pending" } });
    const id = r.body.action.id as string;
    expect(db.select().from(fileShare).all()).toEqual([]);
    expect(db.select().from(fileShareRecipient).all()).toEqual([]);
    expect(api.sent).toEqual([]);
    expect(api.notified.filter((n) => n.url === "/approvazioni").map((n) => n.userIds)).toEqual([["admin1"]]); // shares: admins only
    expect(row(id)).toMatchObject({ recipients: ["mario@rossi.it"], targetType: "files", targetId: "locale" });

    const out = await approveAction(db, id, { id: "admin1" }, api.deps);
    expect(out).toMatchObject({ status: "done", result: { recipientsSent: 1, recipientsFailed: 0, shareId: expect.any(String) } });
    const s = db.select().from(fileShare).all();
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ createdById: "admin1", proposedByActionId: id, title: "Logo", kind: "link", paths: ["Clienti/Rossi"] });
    expect(s[0].expiresAt?.toISOString()).toBe(days(7).toISOString());
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0].to).toBe("mario@rossi.it");
    expect(api.sent[0].text).toMatch(/\/t\//); // the recipient's personal link is in the email only
    expect(JSON.stringify(row(id))).not.toMatch(/\/t\/|https?:|token/i);
    const dto = await api.call(`/actions/${id}`);
    expect(dto.body.action).toMatchObject({ status: "done", result: { shareId: s[0].id } });
    expectNoDenylisted(dto.body);
  });

  it("a person who is not an admin cannot approve a share, not even the project's assignee", async () => {
    const { api, db, share, row } = fixture();
    const id = (await share({ recipients: [] })).body.action.id;
    await expect(approveAction(db, id, { id: "u1" }, api.deps)).rejects.toThrow(ACTION_NOT_ALLOWED);
    expect(row(id).status).toBe("pending");
    expect(listActionsFor(db, "u1", API_NOW).pending).toEqual([]);
    expect(pendingCountFor(db, "u1", API_NOW)).toBe(0);
    expect(pendingCountFor(db, "admin1", API_NOW)).toBe(1);
  });

  it("files that vanished or an address that is no longer known before approval: failed, nothing shared", async () => {
    const fx = fixture();
    const a = (await fx.share({ recipients: ["mario@rossi.it"] })).body.action.id;
    kit.locale.files.delete("Clienti/Rossi/logo.png");
    const out = await approveAction(fx.db, a, { id: "admin1" }, fx.api.deps);
    expect(out.status).toBe("failed");
    expect(out.error).toMatch(/non esiste più/);
    expect(fx.db.select().from(fileShare).all()).toEqual([]);

    kit.locale.put("Clienti/Rossi/logo.png", "PNG");
    const b = (await fx.share({ recipients: ["mario@rossi.it"] }, { idempotencyKey: "share-key-second" })).body.action.id;
    fx.db.update(customer).set({ email: "nuovo@rossi.it" }).where(eq(customer.id, fx.c.id)).run();
    const out2 = await approveAction(fx.db, b, { id: "admin1" }, fx.api.deps);
    expect(out2.status).toBe("failed");
    expect(out2.error).toMatch(/non è più noto/);

    kit.locale.put("Clienti/Rossi/logo.png", "PNG");
    fx.db.update(customer).set({ email: "mario@rossi.it" }).where(eq(customer.id, fx.c.id)).run();
    const c = (await fx.share({ recipients: [], expiresAt: days(1).toISOString() }, { idempotencyKey: "share-key-third" })).body.action.id;
    const late = { ...fx.api.deps, now: () => days(1.5) };
    // 1.5 days later the approval is allowed, but the expiry is already past
    const out3 = await approveAction(fx.db, c, { id: "admin1" }, late);
    expect(out3.status).toBe("failed");
    expect(out3.error).toMatch(/scadenza/);
    expect(fx.db.select().from(fileShare).all()).toEqual([]);
    expect(fx.api.sent).toEqual([]);
  });

  it("flags a share to an address whose customer's contact was changed by a service account", async () => {
    const { db, c, share, row } = fixture();
    db.update(customer).set({ contactChangedByServiceAt: days(-1) }).where(eq(customer.id, c.id)).run();
    expect(row((await share({ recipients: ["mario@rossi.it"] })).body.action.id).contactChangedWarning).toBe(true);
  });

  it("an agent-created customer is flagged (7 days) and a share to its email shows the warning, not a hidden bypass", async () => {
    const { api, db, share, row } = fixture({ scopes: [...SCOPES, "customers:write", "customers:contact"] });
    const created = await api.call("/customers", { method: "POST", body: { name: "Finto Cliente", email: "evil@attacker.example" } });
    expect(created.status).toBe(201);
    const stored = db.select().from(customer).where(eq(customer.id, created.body.id)).get()!;
    expect(stored.contactChangedByServiceAt?.getTime()).toBe(API_NOW.getTime());
    const r = await share({ recipients: ["evil@attacker.example"] });
    expect(r.status).toBe(202);
    const a = row(r.body.action.id);
    expect(a.contactChangedWarning).toBe(true);
    const [v] = describeActions(db, [a], API_NOW);
    expect(v.contactWarning).toBe(true);
    expect(v.recipientInfo).toEqual([{ address: "evil@attacker.example", source: "customer", customerName: "Finto Cliente", changed: true }]);
    expect(v.senderWarning).toBe(false);
    // 8 days later the flag has expired
    expect(describeActions(db, [a], days(8))[0].recipientInfo[0].changed).toBe(false);
    // a person creating a customer never sets the flag
    expect(createCustomer(db, { name: "Persona", email: "p@x.it" }, API_NOW).contactChangedByServiceAt).toBeNull();
  });

  it("a recipient known only as the sender of a received email is shown with its provenance and a warning, stored at proposal and recomputed live", async () => {
    const { api, db, c, share, row } = fixture();
    db.run(sql`PRAGMA foreign_keys=OFF`);
    db.insert(mailMessage)
      .values({
        id: "m1", accountId: "acc", folderId: "fld", uid: 1, uidValidity: 1, threadId: "t1", messageId: "<m1@x>", subject: "Ciao",
        fromName: "Qualcuno", fromAddress: "planted@attacker.example", to: [{ name: "", address: "info@example.com" }],
        date: API_NOW, receivedAt: API_NOW, bodyText: "x", bodyState: "testo", createdAt: API_NOW,
      })
      .run();
    const r = await share({ recipients: ["mario@rossi.it", "planted@attacker.example"] });
    expect(r.status).toBe(202);
    expect(row(r.body.action.id).payload).toMatchObject({ recipientSources: { "mario@rossi.it": "customer", "planted@attacker.example": "sender" } });
    const dto = (await api.call(`/actions/${r.body.action.id}`)).body.action;
    expect(dto.senderOnlyWarning).toBe(true);
    expect(dto.recipientSources).toEqual([
      { address: "mario@rossi.it", source: "customer" },
      { address: "planted@attacker.example", source: "sender" },
    ]);
    expectNoDenylisted(dto);
    const [v] = describeActions(db, [row(r.body.action.id)], API_NOW);
    expect(v.senderWarning).toBe(true);
    expect(v.recipientInfo).toEqual([
      { address: "mario@rossi.it", source: "customer", customerName: "Mario Rossi", changed: false },
      { address: "planted@attacker.example", source: "sender", customerName: null, changed: false },
    ]);
    // only customers: no sender warning
    const only = await share({ recipients: ["mario@rossi.it"] });
    expect((await api.call(`/actions/${only.body.action.id}`)).body.action.senderOnlyWarning).toBe(false);
    expect(describeActions(db, [row(only.body.action.id)], API_NOW)[0].senderWarning).toBe(false);
    // the planted address becomes the email of a customer: live provenance follows
    db.update(customer).set({ email: "planted@attacker.example" }).where(eq(customer.id, c.id)).run();
    expect(describeActions(db, [row(r.body.action.id)], API_NOW)[0].recipientInfo[1].source).toBe("customer");
  });

  it("knows the senders of the synced mailboxes as well as the customers' emails", () => {
    const { db, message } = mailSetup();
    createCustomer(db, { name: "Mario", email: "Mario@Rossi.it", phone: "3331112222" }, API_NOW);
    message({ fromAddress: "lead@nuovo.example" });
    expect(isKnownAddress(db, "LEAD@nuovo.example")).toBe(true);
    expect(isKnownAddress(db, "mario@rossi.it")).toBe(true);
    expect(isKnownAddress(db, "ignoto@nuovo.example")).toBe(false);
  });
});

describe("what /approvazioni shows", () => {
  it("lists to each person only what they may decide, with content, recipients, project, customer, key and the contact warning", async () => {
    const { api, db, c, j, propose, share } = fixture();
    const q = (await propose(j.id, QUOTE)).body.action.id;
    const s = (await share({ recipients: ["mario@rossi.it"], message: "Ecco" })).body.action.id;
    expect(listActionsFor(db, "u1", API_NOW).pending.map((a) => a.id)).toEqual([q]); // the assignee: the project's request only
    expect(listActionsFor(db, "u2", API_NOW).pending).toEqual([]); // someone else's project
    expect(listActionsFor(db, "admin1", API_NOW).pending.map((a) => a.id).sort()).toEqual([q, s].sort());
    expect(listActionsFor(db, api.account.id, API_NOW)).toEqual({ pending: [], recent: [] }); // never a service account
    expect(pendingCountFor(db, "u1", API_NOW)).toBe(1);
    expect(pendingCountFor(db, "admin1", API_NOW)).toBe(2);

    db.update(customer).set({ contactChangedByServiceAt: days(-2) }).where(eq(customer.id, c.id)).run(); // changed after the request: still warned
    const rows = listActionsFor(db, "admin1", API_NOW).pending;
    const views = describeActions(db, rows, API_NOW);
    const quote = views.find((v) => v.id === q)!;
    expect(quote).toMatchObject({
      kindLabel: "Invio del preventivo",
      status: "pending",
      recipients: ["mario@rossi.it"],
      contactWarning: true,
      job: { id: j.id, title: "Sito vetrina" },
      customer: { id: c.id, name: "Mario Rossi", email: "mario@rossi.it" },
    });
    expect(quote.keyName).toMatch(/^key-/);
    expect(quote.preview).toEqual(expect.arrayContaining([{ label: "Descrizione", value: "Sito vetrina di cinque pagine" }]));
    expect(quote.preview.find((p) => p.label === "Importo")!.value).toMatch(/1\.250,00/);
    expect(quote.expiresAt.toISOString()).toBe(days(7).toISOString());
    const sh = views.find((v) => v.id === s)!;
    expect(sh).toMatchObject({ job: null, recipients: ["mario@rossi.it"], contactWarning: true });
    expect(sh.preview.map((p) => p.label)).toEqual(["Titolo", "Messaggio", "File", "Archivio", "Scadenza", "Azione"]);
    expect(JSON.stringify(views)).not.toMatch(/\/t\/|wa\.me|token/i);
  });

  it("keeps what was decided for 30 days, a failed one with its reason", async () => {
    const { api, db, j, propose } = fixture();
    const id = (await propose(j.id, { kind: "receipt" })).body.action.id;
    db.update(job).set({ status: "chiuso" }).where(eq(job.id, j.id)).run();
    await approveAction(db, id, { id: "u1" }, api.deps);
    const { pending, recent } = listActionsFor(db, "u1", API_NOW);
    expect(pending).toEqual([]);
    const [v] = describeActions(db, recent, API_NOW);
    expect(v).toMatchObject({ status: "failed", error: expect.stringMatching(/chiuso/) });
    expect(listActionsFor(db, "u1", days(31)).recent).toEqual([]);
  });
});

describe("GET /actions", () => {
  it("lists only this key's requests, filters by status, pages, and 404s on another key's", async () => {
    const { api, j, propose, share, db } = fixture();
    const a1 = (await propose(j.id, { kind: "receipt" })).body.action.id;
    const a2 = (await share({ recipients: ["mario@rossi.it"] })).body.action.id;
    const other = api.addKey(["jobs:notify"]);
    const o1 = (await propose(j.id, { kind: "receipt" }, { key: other.plaintext })).body.action.id;
    rejectAction(db, a1, { id: "u1" }, API_NOW);

    const all = await api.call("/actions");
    expect(all.status).toBe(200);
    expect(all.body.items.map((i: { id: string }) => i.id).sort()).toEqual([a1, a2].sort());
    expect(all.body.nextCursor).toBeNull();
    expect((await api.call("/actions", { query: { status: "rejected" } })).body.items.map((i: { id: string }) => i.id)).toEqual([a1]);
    expect((await api.call("/actions", { query: { status: "bogus" } })).status).toBe(422);

    const p1 = await api.call("/actions", { query: { limit: "1" } });
    expect(p1.body.items).toHaveLength(1);
    expect(p1.body.nextCursor).toEqual(expect.any(String));
    const p2 = await api.call("/actions", { query: { limit: "1", cursor: p1.body.nextCursor } });
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.items[0].id).not.toBe(p1.body.items[0].id);

    expect((await api.call(`/actions/${a1}`)).body.action).toMatchObject({ id: a1, status: "rejected", kind: "receipt.send", recipients: ["mario@rossi.it"] });
    expect((await api.call(`/actions/${o1}`)).status).toBe(404); // the same account, another key
    expect((await api.call(`/actions/${a1}`, { key: other.plaintext })).status).toBe(404);
    expect((await api.call("/actions/nope")).status).toBe(404);
    expect((await api.call("/actions", { key: api.addKey(["jobs:read"]).plaintext })).status).toBe(403);
    expect((await api.call("/actions", { key: api.addKey(["files:share"]).plaintext })).status).toBe(200);
  });

  it("the customer's address needs customers:read; shares' recipients are the agent's own; the output is clean", async () => {
    const { api, j, propose, share } = fixture();
    const a1 = (await propose(j.id, { kind: "receipt" })).body.action.id;
    const a2 = (await share({ recipients: ["mario@rossi.it"] })).body.action.id;
    const narrow = api.addKey(["jobs:notify", "files:share"]);
    const n1 = (await api.call(`/actions/${a1}`, { key: narrow.plaintext }));
    expect(n1.status).toBe(404); // not this key's
    const mine = fixture({ scopes: ["jobs:notify", "files:share"] });
    const m1 = (await mine.propose(mine.j.id, { kind: "receipt" })).body.action.id;
    const m2 = (await mine.share({ recipients: ["mario@rossi.it"] })).body.action.id;
    const d1 = (await mine.api.call(`/actions/${m1}`)).body;
    expect(d1.action.recipients).toBeUndefined();
    expect(d1.action.recipientCount).toBe(1);
    expect(JSON.stringify(d1)).not.toContain("mario@rossi.it");
    expect((await mine.api.call(`/actions/${m2}`)).body.action.recipients).toEqual(["mario@rossi.it"]);
    expect((await api.call(`/actions/${a1}`)).body.action.recipients).toEqual(["mario@rossi.it"]);
    expect(a2).toBeTruthy();

    const everything = await api.call("/actions");
    expectNoDenylisted(everything.body);
    expect(denylistViolations(everything.body)).toEqual([]);
    const keysOf = (kind: string) => Object.keys(everything.body.items.find((x: { kind: string }) => x.kind === kind)).sort(); // same createdAt: the order is not fixed
    const common = ["contactChangedWarning", "createdAt", "decidedAt", "error", "id", "kind", "recipientCount", "recipients", "result", "senderOnlyWarning", "status", "targetId", "targetType"];
    expect(keysOf("receipt.send")).toEqual(common);
    expect(keysOf("share.create")).toEqual([...common, "recipientSources"].sort());
  });
});

describe("end to end with the outbox mailer (MAIL_TRANSPORT=outbox)", () => {
  it("the customer's mailbox stays empty until a person approves", async () => {
    const outbox = path.join(dataDir, "outbox");
    const files = () => {
      try {
        return readdirSync(outbox).filter((f) => f.endsWith(".json"));
      } catch {
        return []; // the folder does not exist until the first mail
      }
    };
    const { api, db, j, propose } = fixture();
    const deps = { ...api.deps, mailer: mailerFromEnv({ MAIL_TRANSPORT: "outbox" }) };
    const id = (await propose(j.id, QUOTE)).body.action.id;
    expect(files()).toEqual([]); // proposed, nothing sent

    expect((await approveAction(db, id, { id: "u1" }, deps)).status).toBe("done");
    const sent = files();
    expect(sent).toHaveLength(1);
    const mail = JSON.parse(readFileSync(path.join(outbox, sent[0]), "utf8")) as { to: string; subject: string; text: string };
    expect(mail.to).toBe("mario@rossi.it");
    expect(mail.text).toMatch(/preventivo/i);
  });
});
