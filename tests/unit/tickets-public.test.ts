import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { mailDraft, pushSubscription, ticket, ticketBlock, ticketEvent, ticketMessage } from "@/db/schema";
import { TICKET_LIMITS as L } from "@/domain/tickets/types";
import { updateSettings } from "@/server/settings";
import { clearDnsCache, count, DAY, HOUR, recordSubmission } from "@/server/tickets/antibot";
import { confirmTicket, createTicket, setStatus } from "@/server/tickets/core";
import { ticketUploadPath } from "@/server/tickets/files";
import {
  confirmFromPortal,
  customerReopen,
  customerReply,
  customerResolve,
  loadPortal,
  refreshChallenge,
  requestRecovery,
  submitCsat,
  submitTicket,
  type PublicCtx,
} from "@/server/tickets/public";
import { NOW, webInput } from "./tickets-kit";
import { ctxFor, fakeSmtp, formFields, headerOf, LATER, pngBytes, publicDb, solved, type FakeSmtp } from "./tickets-public-kit";

const at = (ms: number) => new Date(NOW.getTime() + ms);
const D = 86_400_000;
vi.setConfig({ testTimeout: 120_000 });
let seq = 0;
const TOPICS = ["Fattura errata", "Dominio scaduto", "Email non arrivano", "Immagini sfocate", "Menu rotto", "Certificato scaduto", "Backup mancante", "Form contatti muto"];
const fresh = () => ({ subject: `${TOPICS[seq++ % TOPICS.length]} sul mio sito` });

let dir: string;
const previousData = process.env.DATA_DIR;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ticket-public-"));
  process.env.DATA_DIR = dir;
});
afterAll(() => {
  if (previousData === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousData;
  rmSync(dir, { recursive: true, force: true });
});

type Overrides = Partial<typeof formFields> & Record<string, unknown>;

/** Submits the form with a freshly solved challenge. */
async function submit(db: Db, smtp: FakeSmtp, over: Overrides = {}, files: File[] = [], ctx: Partial<PublicCtx> = {}) {
  const pow = await solved(db, ctx.now ? new Date(ctx.now.getTime() - 5000) : NOW);
  return submitTicket(db, { ...formFields, ...pow, ...over }, files, ctxFor(smtp, ctx));
}

const tickets = (db: Db) => db.select().from(ticket).all();
const tokenIn = (smtp: FakeSmtp, i = 0) => /\/tickets\/([A-Za-z0-9_-]{43})/.exec(smtp.sent[i].summary.text)![1];

describe("antibot layers of the form", () => {
  it("honeypot: a filled trap answers like a success, creates nothing and sends nothing", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const r = await submitTicket(db, { ...formFields, website: "http://spam.example.org" }, [], ctxFor(smtp));
    expect(r).toEqual({ ok: true, maskedEmail: "c***@example.com" });
    expect(tickets(db)).toHaveLength(0);
    expect(smtp.sent).toHaveLength(0);
  });

  it("a real submission and the silent drops answer with the same shape", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const real = await submit(db, smtp);
    db.insert(ticketBlock).values({ id: randomUUID(), kind: "dominio", value: "blocked.example.org", note: "", createdAt: NOW }).run();
    const blocked = await submit(db, smtp, { email: "x@blocked.example.org" });
    expect(Object.keys(real).sort()).toEqual(Object.keys(blocked).sort());
    expect(blocked).toEqual({ ok: true, maskedEmail: "x***@blocked.example.org".replace("x***", "x***") });
  });

  it("a blocked address or domain: silent success, no ticket, no email", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    db.insert(ticketBlock).values([
      { id: randomUUID(), kind: "email", value: "bad@example.com", note: "", createdAt: NOW },
      { id: randomUUID(), kind: "dominio", value: "spam.example.org", note: "", createdAt: NOW },
    ]).run();
    for (const email of ["Bad@Example.com", "anyone@spam.example.org", "anyone@sub.spam.example.org"]) {
      const r = await submit(db, smtp, { email });
      expect(r.ok).toBe(true);
    }
    expect(tickets(db)).toHaveLength(0);
    expect(smtp.sent).toHaveLength(0);
  });

  it("an address with 3 unconfirmed tickets gets a silent success: no 4th ticket, no email", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) expect((await submit(db, smtp, fresh(), [], { ip: null })).ok).toBe(true);
    expect(tickets(db)).toHaveLength(3);
    expect(smtp.sent).toHaveLength(3);
    const r = await submit(db, smtp, fresh(), [], { ip: null });
    expect(r).toEqual({ ok: true, maskedEmail: "c***@example.com" });
    expect(tickets(db)).toHaveLength(3);
    expect(smtp.sent).toHaveLength(3);
    // another address is not affected; a confirmed ticket frees a slot
    expect((await submit(db, smtp, { email: "altra@example.com" }, [], { ip: null })).ok).toBe(true);
    expect(tickets(db)).toHaveLength(4);
    confirmTicket(db, tickets(db)[0].id, { now: LATER });
    // (3 confirmation emails an hour per address is a further, separate limit: wait it out)
    expect((await submit(db, smtp, fresh(), [], { ip: null, now: at(2 * HOUR) })).ok).toBe(true);
    expect(tickets(db)).toHaveLength(5);
  });

  it("at most 5 submissions a day for an address (silent), counted before the pending check", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const hourly = (i: number) => ({ ip: null, now: at(i * 61 * 60_000) });
    for (let i = 0; i < 5; i++) {
      await submit(db, smtp, fresh(), [], hourly(i));
      for (const t of tickets(db)) if (t.status === "da_confermare") confirmTicket(db, t.id, { now: LATER });
    }
    expect(tickets(db)).toHaveLength(5);
    const r = await submit(db, smtp, fresh(), [], hourly(5));
    expect(r.ok).toBe(true);
    expect(tickets(db)).toHaveLength(5);
  });

  it("limits each IP to 3 submissions in 10 minutes with a real error; an unknown IP is not limited", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 3; i++) expect((await submit(db, smtp, { email: `u${i}@example.com` })).ok).toBe(true);
    const r = await submit(db, smtp, { email: "u9@example.com" });
    expect(r).toMatchObject({ ok: false, refresh: true });
    expect((r as { error: string }).error).toMatch(/Troppe richieste/);
    expect(tickets(db)).toHaveLength(3);
    // another IP and the same IP after the window
    expect((await submit(db, smtp, { email: "u4@example.com" }, [], { ip: "198.51.100.9" })).ok).toBe(true);
    expect((await submit(db, smtp, { email: "u5@example.com" }, [], { now: at(11 * 60_000) })).ok).toBe(true);
    // unknown IP: only the per-address and global limits apply
    for (let i = 0; i < 6; i++) expect((await submit(db, smtp, { email: `n${i}@example.com` }, [], { ip: null })).ok).toBe(true);
  });

  it("10 a day per IP", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 10; i++) {
      const now = at(i * 11 * 60_000);
      const r = await submit(db, smtp, { email: `d${i}@example.com` }, [], { now });
      expect(r.ok).toBe(true);
    }
    const r = await submit(db, smtp, { email: "d99@example.com" }, [], { now: at(2 * HOUR) });
    expect(r.ok).toBe(false);
    expect(tickets(db)).toHaveLength(10);
    void DAY;
  });

  it("above 100 submissions an hour the form says so and the administrators are warned", async () => {
    const db = publicDb();
    db.insert(pushSubscription).values({ id: "s1", userId: "admin", endpoint: "https://push.example.com/1", p256dh: "p", auth: "a", createdAt: NOW }).run();
    const smtp = fakeSmtp();
    const sendPush = vi.fn(async () => "ok" as const);
    for (let i = 0; i < 101; i++) recordSubmission(db, LATER);
    const r = await submit(db, smtp, {}, [], { sendPush });
    expect(r).toMatchObject({ ok: false });
    expect((r as { error: string }).error).toMatch(/Troppe richieste in questo momento/);
    await vi.waitFor(() => expect(sendPush).toHaveBeenCalledTimes(1));
    expect(tickets(db)).toHaveLength(0);
  });

  it("the antispam challenge is required: missing, wrong, reused, too early", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const none = await submitTicket(db, { ...formFields }, [], ctxFor(smtp));
    expect(none).toMatchObject({ ok: false, refresh: true });
    const pow = await solved(db);
    const wrong = await submitTicket(db, { ...formFields, ...pow, nonce: "1" }, [], ctxFor(smtp, { ip: null }));
    expect(wrong).toMatchObject({ ok: false, refresh: true });
    expect((await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp, { ip: null }))).ok).toBe(true);
    const again = await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp, { ip: null }));
    expect(again).toMatchObject({ ok: false, refresh: true });
    const early = await submitTicket(db, { ...formFields, ...(await solved(db)) }, [], ctxFor(smtp, { ip: null, now: at(1000) }));
    expect(early).toMatchObject({ ok: false, refresh: true });
    expect(tickets(db)).toHaveLength(1);
  });

  it("field errors do not spend the challenge, so the corrected form goes through", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    const bad = await submitTicket(db, { ...formFields, ...pow, name: "", subject: "no", description: "corta", privacy: false, category: "" }, [], ctxFor(smtp));
    expect(bad).toMatchObject({ ok: false });
    const fe = (bad as { fieldErrors: Record<string, string> }).fieldErrors;
    expect(Object.keys(fe).sort()).toEqual(["category", "description", "name", "privacy", "subject"]);
    expect((bad as { refresh?: boolean }).refresh).toBeUndefined();
    expect((await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp))).ok).toBe(true);
  });

  it("the email domain is checked (injected resolver and TICKET_DNS=fake)", async () => {
    clearDnsCache();
    const db = publicDb();
    const smtp = fakeSmtp();
    const noData = () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" }));
    const none = { resolveMx: noData, resolve4: noData, resolve6: noData } as unknown as PublicCtx["dns"];
    const r = await submit(db, smtp, { email: "x@missing-domain.test" }, [], { dns: none });
    expect(r).toMatchObject({ ok: false, fieldErrors: { email: expect.stringMatching(/ricevere email/) } });
    expect(tickets(db)).toHaveLength(0);
    vi.stubEnv("TICKET_DNS", "fake");
    try {
      expect(await submit(db, smtp, { email: "x@nope.invalid" }, [], { dns: undefined })).toMatchObject({ ok: false });
      expect((await submit(db, smtp, { email: "x@example.org" }, [], { dns: undefined })).ok).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("limits the links in the description and refuses HTML and BBCode links", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const many = `Guardi questi indirizzi: ${[1, 2, 3, 4, 5, 6].map((i) => `https://example.com/${i}`).join(" ")}`;
    expect(await submit(db, smtp, { description: many })).toMatchObject({ ok: false, fieldErrors: { description: expect.stringMatching(/al massimo 5 link/) } });
    expect(await submit(db, smtp, { description: 'Vedere <a href="http://x.example.com">qui</a> per favore ciao' })).toMatchObject({ ok: false });
    expect(await submit(db, smtp, { description: "Vedere [url=http://x.example.com]qui[/url] per favore ciao" })).toMatchObject({ ok: false });
    expect((await submit(db, smtp, { description: many.replace(" https://example.com/6", "") })).ok).toBe(true);
  });

  it("subject and description must differ", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const same = "Il sito non si apre da stamattina, aiuto";
    expect(await submit(db, smtp, { subject: same, description: same })).toMatchObject({ ok: false, fieldErrors: { description: expect.any(String) } });
  });

  it("is closed when the service is off", async () => {
    const db = publicDb({ enabled: false });
    const r = await submit(db, fakeSmtp());
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/non è al momento disponibile/) });
  });

  it("refreshChallenge hands out a challenge, 30 per 10 minutes per IP", () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (let i = 0; i < 30; i++) expect(refreshChallenge(db, ctxFor(smtp)).ok).toBe(true);
    expect(refreshChallenge(db, ctxFor(smtp))).toMatchObject({ ok: false });
    expect(refreshChallenge(db, ctxFor(smtp, { ip: "198.51.100.1" })).ok).toBe(true);
    expect(refreshChallenge(db, ctxFor(smtp, { ip: null })).ok).toBe(true);
  });
});

describe("creation and confirmation email", () => {
  it("creates a da_confermare web ticket with the right data and one confirmation email", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const r = await submit(db, smtp, { phone: "+39 333 1234567", company: "Rossi Srl", domain: "https://www.Rossi.example.com/shop", blocking: true });
    expect(r).toEqual({ ok: true, maskedEmail: "c***@example.com" });
    const t = tickets(db)[0];
    expect(t).toMatchObject({
      status: "da_confermare", channel: "web", category: "sito", requesterEmail: "cliente@example.com", requesterName: "Mario Rossi",
      requesterPhone: "+39 333 1234567", requesterCompany: "Rossi Srl", domain: "rossi.example.com", blocking: true, priority: 2,
    });
    expect(t.ipHash).toHaveLength(32);
    expect(t.ipHash).not.toContain("203");
    expect(t.firstResponseDueAt).toBeNull();
    expect(smtp.sent).toHaveLength(1);
    const mail = smtp.sent[0];
    expect(mail.summary.subject).toBe(`Confermi la sua richiesta [T-${t.number}]`);
    expect(mail.summary.text).toContain(`https://crm.example.com/tickets/${t.publicToken}`);
    expect(headerOf(mail, "Auto-Submitted")).toBe("auto-generated");
    // nothing reaches the staff before the confirmation
    expect(db.select().from(ticketEvent).all().filter((e) => e.type === "confermato")).toHaveLength(0);
  });

  it("an email that cannot be sent: the error of the design, nothing left behind", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    smtp.fail();
    const r = await submit(db, smtp);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Non siamo riusciti a inviarle l'email di conferma/), refresh: true });
    expect(JSON.stringify(r)).not.toContain("smtp-secret-pw");
    expect(tickets(db)).toHaveLength(0);
    expect(db.select().from(ticketMessage).all()).toHaveLength(0);
  });

  it("an automatic or CRM address gets a silent success and no ticket", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    for (const email of ["no-reply@example.com", "supporto@example.com"]) {
      expect((await submit(db, smtp, { email }, [], { ip: null })).ok).toBe(true);
    }
    expect(tickets(db)).toHaveLength(0);
    expect(smtp.sent).toHaveLength(0);
  });

  it("saves valid attachments and refuses a .png that is really HTML (ticket not created)", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const fake = new File(["<html><script>alert(1)</script></html>"], "foto.png", { type: "image/png" });
    const bad = await submit(db, smtp, {}, [fake]);
    expect(bad).toMatchObject({ ok: false, fieldErrors: { attachments: expect.stringMatching(/PDF/) } });
    expect(tickets(db)).toHaveLength(0);
    const good = await submit(db, smtp, {}, [new File([new Uint8Array(pngBytes())], "../../foto.png", { type: "image/png" })]);
    expect(good.ok).toBe(true);
    const t = tickets(db)[0];
    const att = db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, t.id)).get()!.attachments;
    expect(att).toHaveLength(1);
    expect(att[0]).toMatchObject({ filename: "foto.png", mime: "image/png" });
    expect(existsSync(ticketUploadPath(t.id, att[0].id))).toBe(true);
  });

  it("files over the limits are refused without consuming the challenge; too many files too", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const pow = await solved(db);
    const big = new File([new Uint8Array(Buffer.concat([pngBytes(), Buffer.alloc(L.files.perFileBytes)]))], "big.png");
    const r = await submitTicket(db, { ...formFields, ...pow }, [big], ctxFor(smtp));
    expect(r).toMatchObject({ ok: false, fieldErrors: { attachments: expect.any(String) } });
    const four = [1, 2, 3, 4].map((i) => new File([new Uint8Array(pngBytes())], `${i}.png`));
    expect(await submitTicket(db, { ...formFields, ...pow }, four, ctxFor(smtp))).toMatchObject({ ok: false });
    expect((await submitTicket(db, { ...formFields, ...pow }, [], ctxFor(smtp))).ok).toBe(true);
  });

  it("when the disk quota is full the request is accepted without attachments and says so", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const t0 = createTicket(db, { ...webInput, requesterEmail: "other@example.com", attachments: [{ id: randomUUID(), filename: "x.pdf", mime: "application/pdf", size: L.quotaBytes }] }, { now: NOW }).ticket;
    expect(t0.id).toBeTruthy();
    const r = await submit(db, smtp, {}, [new File([new Uint8Array(pngBytes())], "a.png")]);
    expect(r).toEqual({ ok: true, maskedEmail: "c***@example.com", attachmentsDropped: true });
    const t = tickets(db).find((x) => x.requesterEmail === "cliente@example.com")!;
    expect(db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, t.id)).get()!.attachments).toEqual([]);
  });
});

describe("complete flow: form, confirmation, portal", () => {
  it("submit → confirmation email → confirm → nuovo → reply → resolve → rating once", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    db.insert(pushSubscription).values({ id: "p1", userId: "op1", endpoint: "https://push.example.com/1", p256dh: "p", auth: "a", createdAt: NOW }).run();
    const sendPush = vi.fn(async () => "ok" as const);
    const ctx = ctxFor(smtp, { sendPush });
    expect((await submit(db, smtp, {}, [], { sendPush })).ok).toBe(true);
    const token = tokenIn(smtp);
    const t0 = tickets(db)[0];
    expect(t0.publicToken).toBe(token);

    // the portal before the confirmation: summary + confirm button only
    const before = loadPortal(db, token, LATER)!;
    expect(before).toMatchObject({ status: "da_confermare", statusLabel: "In attesa di conferma", mode: "full" });
    expect(before.can).toEqual({ confirm: true, reply: false, resolve: false, reopen: false, rate: false });
    expect(before.messages.map((m) => m.body)).toEqual([formFields.description]);
    expect(await customerReply(db, { token, body: "Posso già scrivere?" }, [], ctx)).toMatchObject({ ok: false });

    // a GET never confirms: only the explicit action does
    expect(tickets(db)[0].status).toBe("da_confermare");
    expect(await confirmFromPortal(db, token, ctx)).toEqual({ ok: true, confirmed: true });
    const t1 = tickets(db)[0];
    expect(t1).toMatchObject({ status: "nuovo", ackSentAt: null });
    expect(t1.confirmedAt).not.toBeNull();
    expect(t1.firstResponseDueAt).not.toBeNull();
    expect(sendPush).toHaveBeenCalled();
    // a second click is harmless
    expect(await confirmFromPortal(db, token, ctx)).toEqual({ ok: true, confirmed: false });
    expect(smtp.sent).toHaveLength(1); // the acknowledgement is the worker's job

    // the customer writes from the portal
    const reply = await customerReply(db, { token, body: "Ecco altri dettagli: succede solo da telefono." }, [new File([new Uint8Array(pngBytes())], "schermata.png")], ctx);
    expect(reply).toMatchObject({ ok: true, token, createdNew: false });
    const view = loadPortal(db, token, LATER)!;
    expect(view.messages.map((m) => [m.from, m.author])).toEqual([["cliente", "Lei"], ["cliente", "Lei"]]);
    expect(view.messages[1].attachments).toEqual([{ name: "schermata.png", size: expect.any(Number) }]);
    expect(view.can).toMatchObject({ confirm: false, reply: true, resolve: true, reopen: false, rate: false });
    expect(tickets(db)[0].lastCustomerAt!.getTime()).toBe(LATER.getTime());

    // the customer closes it themselves: no «resolved» email is due
    expect(await customerResolve(db, token, ctx)).toEqual({ ok: true });
    const t2 = tickets(db)[0];
    expect(t2).toMatchObject({ status: "risolto" });
    expect(t2.resolvedNoticeAt).not.toBeNull();
    const done = loadPortal(db, token, LATER)!;
    expect(done.can).toMatchObject({ resolve: false, reopen: true, rate: true });

    // the rating: once
    expect(await submitCsat(db, { token, rating: "5", comment: "Servizio rapido" }, ctx)).toEqual({ ok: true });
    expect(tickets(db)[0]).toMatchObject({ csatRating: 5, csatComment: "Servizio rapido" });
    expect(await submitCsat(db, { token, rating: "1" }, ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/già lasciato/) });
    expect(tickets(db)[0].csatRating).toBe(5);
    expect(loadPortal(db, token, LATER)).toMatchObject({ rating: { value: 5, comment: "Servizio rapido" }, can: { rate: false } });
    expect(db.select().from(ticketEvent).all().filter((e) => e.type === "voto")).toHaveLength(1);
  });

  it("the customer can reopen a resolved ticket, and write to it", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const ctx = ctxFor(smtp);
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "risolto", { kind: "staff", userId: "op1" }, { now: at(1000) });
    expect(await customerReopen(db, t.publicToken, ctx)).toEqual({ ok: true });
    expect(tickets(db)[0]).toMatchObject({ status: "nuovo", lastCustomerAt: LATER });
    expect(db.select().from(ticketEvent).all().filter((e) => e.type === "riaperto")).toHaveLength(1);
    // not resolved any more: nothing to reopen
    expect(await customerReopen(db, t.publicToken, ctx)).toMatchObject({ ok: false });
    // writing to a resolved ticket reopens it too
    setStatus(db, t.id, "risolto", { kind: "staff", userId: "op1" }, { now: at(2000) });
    expect(await customerReply(db, { token: t.publicToken, body: "Il problema è tornato." }, [], ctx)).toMatchObject({ ok: true, createdNew: false });
    expect(tickets(db)[0].status).toBe("nuovo");
  });

  it("a closed ticket reopens within reopenDays and not after", async () => {
    const db = publicDb({ reopenDays: 30 });
    const smtp = fakeSmtp();
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "chiuso", { kind: "staff", userId: "op1" }, { now: NOW });
    expect(loadPortal(db, t.publicToken, at(29 * D))!.can.reopen).toBe(true);
    expect(loadPortal(db, t.publicToken, at(31 * D))!.can.reopen).toBe(false);
    const late = await customerReopen(db, t.publicToken, ctxFor(smtp, { now: at(31 * D) }));
    expect(late).toMatchObject({ ok: false, error: expect.stringMatching(/troppo tempo/) });
    expect(await customerReopen(db, t.publicToken, ctxFor(smtp, { now: at(29 * D) }))).toEqual({ ok: true });
  });

  it("a reply to a ticket closed for more than reopenDays opens a new ticket and the customer is told its token", async () => {
    const db = publicDb({ reopenDays: 30 });
    const smtp = fakeSmtp();
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "chiuso", { kind: "staff", userId: "op1" }, { now: NOW });
    const r = await customerReply(db, { token: t.publicToken, body: "Salve, ho ancora un problema." }, [new File([new Uint8Array(pngBytes())], "n.png")], ctxFor(smtp, { now: at(40 * D) }));
    expect(r).toMatchObject({ ok: true, createdNew: true });
    const next = tickets(db).find((x) => x.id !== t.id)!;
    expect((r as { token: string }).token).toBe(next.publicToken);
    expect(next.previousTicketId).toBe(t.id);
    const att = db.select().from(ticketMessage).where(eq(ticketMessage.ticketId, next.id)).get()!.attachments;
    expect(existsSync(ticketUploadPath(next.id, att[0].id))).toBe(true);
    expect(existsSync(ticketUploadPath(t.id, att[0].id))).toBe(false);
  });

  it("replies are limited to 10 an hour per ticket and 20 an hour per IP", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const ctx = ctxFor(smtp);
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    for (let i = 0; i < 10; i++) expect((await customerReply(db, { token: t.publicToken, body: `messaggio ${i}` }, [], ctx)).ok).toBe(true);
    expect(await customerReply(db, { token: t.publicToken, body: "undicesimo" }, [], ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/Troppe richieste/) });
    // the IP limit applies across tickets
    const others = [1, 2, 3].map((i) => confirmTicket(db, createTicket(db, { ...webInput, requesterEmail: `o${i}@example.com` }, { now: NOW }).ticket.id, { now: NOW })!);
    let ok = 0;
    for (let i = 0; i < 12; i++) if ((await customerReply(db, { token: others[i % 3].publicToken, body: `x ${i}` }, [], ctx)).ok) ok++;
    expect(ok).toBe(10); // 10 replies already counted for this IP
    // an unknown IP is limited per ticket only
    expect((await customerReply(db, { token: others[0].publicToken, body: "ancora" }, [], ctxFor(smtp, { ip: null }))).ok).toBe(true);
  });

  it("validates the reply and the rating", async () => {
    const db = publicDb();
    const ctx = ctxFor(fakeSmtp());
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    expect(await customerReply(db, { token: t.publicToken, body: "   " }, [], ctx)).toMatchObject({ ok: false, fieldErrors: { body: expect.any(String) } });
    expect(await customerReply(db, { token: t.publicToken, body: "x".repeat(5001) }, [], ctx)).toMatchObject({ ok: false });
    expect(await customerReply(db, { token: "short", body: "ciao" }, [], ctx)).toMatchObject({ ok: false });
    expect(await customerReply(db, { token: "A".repeat(43), body: "ciao" }, [], ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/non trovata/) });
    // rating only when resolved or closed
    expect(await submitCsat(db, { token: t.publicToken, rating: 5 }, ctx)).toMatchObject({ ok: false });
    setStatus(db, t.id, "risolto", { kind: "staff", userId: "op1" }, { now: NOW });
    for (const rating of [0, 6, 2.5, "x", ""]) expect(await submitCsat(db, { token: t.publicToken, rating }, ctx)).toMatchObject({ ok: false, fieldErrors: { rating: expect.any(String) } });
    expect(await submitCsat(db, { token: t.publicToken, rating: 4, comment: "x".repeat(1001) }, ctx)).toMatchObject({ ok: false, fieldErrors: { comment: expect.any(String) } });
    updateSettings(db, { tickets: { csat: false } }, NOW);
    expect(await submitCsat(db, { token: t.publicToken, rating: 4 }, ctx)).toMatchObject({ ok: false });
    expect(loadPortal(db, t.publicToken, LATER)!.can.rate).toBe(false);
    updateSettings(db, { tickets: { csat: true } }, NOW);
    expect(await submitCsat(db, { token: t.publicToken, rating: 4, comment: "" }, ctx)).toEqual({ ok: true });
    expect(tickets(db)[0].csatComment).toBeNull();
  });
});

describe("portal view", () => {
  it("never shows notes, unsent drafts, events, staff surnames or emails, nor what the CRM knows of the customer", async () => {
    const db = publicDb();
    const t = confirmTicket(db, createTicket(db, { ...webInput, requesterPhone: "+39 333 0000000" }, { now: NOW }).ticket.id, { now: NOW })!;
    const draft = (status: "bozza" | "da_approvare" | "programmata" | "inviata" | "errore") => {
      const id = randomUUID();
      db.insert(mailDraft).values({ id, accountId: "sup", kind: "nuova", status, ticketId: status === "inviata" ? t.id : null, /* open drafts: one per ticket (mail_draft_ticket_open_uq), the portal joins by mailDraftId */ sentAt: status === "inviata" ? at(60_000) : null, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert).run();
      return id;
    };
    const msg = (kind: "staff" | "nota", body: string, mailDraftId: string | null, n: number, authorName = "Anna Verdi") =>
      db.insert(ticketMessage).values({ id: randomUUID(), ticketId: t.id, kind, source: "crm", authorUserId: "op1", authorName, body, mailDraftId, createdAt: at(n * 1000) }).run();
    msg("nota", "NOTA INTERNA riservata", null, 1);
    msg("staff", "BOZZA non approvata", draft("bozza"), 2);
    msg("staff", "DA APPROVARE", draft("da_approvare"), 3);
    msg("staff", "PROGRAMMATA ancora annullabile", draft("programmata"), 4);
    msg("staff", "FALLITA", draft("errore"), 5);
    msg("staff", "Risposta inviata davvero a op1@example.com", draft("inviata"), 6);
    db.insert(ticketMessage).values({ id: randomUUID(), ticketId: t.id, kind: "cliente", source: "email", authorName: "Estraneo", body: "TESTO DA ALTRO INDIRIZZO", foreignSender: true, createdAt: at(7000) }).run();
    const view = loadPortal(db, t.publicToken, LATER)!;
    expect(view.messages.map((m) => m.body)).toEqual([webInput.body, "Risposta inviata davvero a op1@example.com"]);
    const staff = view.messages[1];
    expect(staff).toMatchObject({ from: "staff", author: "Anna — Assistenza inKarma" });
    expect(staff.at).toBe(at(60_000).toISOString());
    const json = JSON.stringify(view);
    for (const secret of ["NOTA INTERNA", "BOZZA", "DA APPROVARE", "PROGRAMMATA", "FALLITA", "Verdi", "ALTRO INDIRIZZO", "Estraneo", "cliente@example.com", "+39 333", "Mario Rossi", t.id, "aiSummary", "ipHash", "assigneeId", "customerId", "op1"]) {
      expect(json.replace("op1@example.com", "")).not.toContain(secret);
    }
    expect(Object.keys(view).sort()).toEqual(["can", "code", "createdAt", "merged", "messages", "mode", "rating", "ratingEnabled", "reopenDays", "resolvedAt", "statusHint", "statusLabel", "status", "subject", "token"].sort());
  });

  it("is null for an unknown or malformed token", () => {
    const db = publicDb();
    for (const token of ["", "short", "A".repeat(43), "../../x", "A".repeat(42) + "!", "A".repeat(44)]) expect(loadPortal(db, token, NOW)).toBeNull();
  });

  it("shows spam as closed, with no conversation and no forms", () => {
    const db = publicDb();
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "spam", { kind: "staff", userId: "op1" }, { now: NOW });
    const v = loadPortal(db, t.publicToken, NOW)!;
    expect(v).toMatchObject({ status: "chiuso", statusLabel: "Chiusa", mode: "summary", messages: [] });
    expect(Object.values(v.can).some(Boolean)).toBe(false);
  });

  it("a ticket closed for over 180 days shows only code, subject and status", () => {
    const db = publicDb();
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "chiuso", { kind: "staff", userId: "op1" }, { now: NOW });
    expect(loadPortal(db, t.publicToken, at(179 * D))!.mode).toBe("full");
    const v = loadPortal(db, t.publicToken, at(181 * D))!;
    expect(v).toMatchObject({ mode: "summary", messages: [], code: `T-${t.number}`, subject: webInput.subject });
    expect(Object.values(v.can).some(Boolean)).toBe(false);
  });

  it("a merged ticket links to the other one only for the same requester", () => {
    const db = publicDb();
    const a = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    const same = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    const other = confirmTicket(db, createTicket(db, { ...webInput, requesterEmail: "altro@example.com" }, { now: NOW }).ticket.id, { now: NOW })!;
    db.update(ticket).set({ mergedIntoId: same.id, status: "chiuso" }).where(eq(ticket.id, a.id)).run();
    expect(loadPortal(db, a.publicToken, NOW)).toMatchObject({ mode: "merged", merged: { code: `T-${same.number}`, token: same.publicToken }, messages: [] });
    db.update(ticket).set({ mergedIntoId: other.id }).where(eq(ticket.id, a.id)).run();
    const v = loadPortal(db, a.publicToken, NOW)!;
    expect(v.merged).toBeNull();
    expect(JSON.stringify(v)).not.toContain(other.publicToken);
    expect(Object.values(v.can).some(Boolean)).toBe(false);
  });

  it("the actions refuse merged and spam tickets", async () => {
    const db = publicDb();
    const ctx = ctxFor(fakeSmtp());
    const t = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, t.id, "spam", { kind: "staff", userId: "op1" }, { now: NOW });
    expect(await customerReply(db, { token: t.publicToken, body: "ciao ciao" }, [], ctx)).toMatchObject({ ok: false });
    expect(await customerResolve(db, t.publicToken, ctx)).toMatchObject({ ok: false });
    expect(await customerReopen(db, t.publicToken, ctx)).toMatchObject({ ok: false });
    expect(await submitCsat(db, { token: t.publicToken, rating: 5 }, ctx)).toMatchObject({ ok: false });
  });
});

describe("recovery", () => {
  const ask = async (db: Db, smtp: FakeSmtp, email: string, ctx: Partial<PublicCtx> = {}, over: Record<string, unknown> = {}) => {
    const pow = await solved(db);
    const r = await requestRecovery(db, { email, website: "", ...pow, ...over }, ctxFor(smtp, ctx));
    if (r.ok) await r.pending;
    return r;
  };
  const shape = (r: Awaited<ReturnType<typeof ask>>) => ({ ok: r.ok, keys: Object.keys(r).sort() });

  it("answers identically with and without tickets; sends one email only when there are some", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const none = await ask(db, smtp, "nessuno@example.com", { ip: null });
    expect(smtp.sent).toHaveLength(0);
    const a = confirmTicket(db, createTicket(db, webInput, { now: NOW }).ticket.id, { now: NOW })!;
    const b = createTicket(db, { ...webInput, subject: "Seconda richiesta" }, { now: NOW }).ticket;
    const some = await ask(db, smtp, "Cliente@Example.com", { ip: null });
    expect(shape(some)).toEqual(shape(none));
    expect(smtp.sent).toHaveLength(1);
    const text = smtp.sent[0].summary.text;
    expect(text).toContain(a.publicToken);
    expect(text).toContain(b.publicToken);
    expect(smtp.sent[0].envelope.to).toEqual(["cliente@example.com"]);
    expect(headerOf(smtp.sent[0], "Auto-Submitted")).toBe("auto-generated");
    expect(smtp.sent[0].summary.subject).toBe("Le sue richieste di assistenza");
  });

  it("excludes spam, merged and tickets older than 90 days, and sends at most 10 links", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    const old = createTicket(db, { ...webInput, subject: "Vecchia" }, { now: at(-91 * D) }).ticket;
    const spam = confirmTicket(db, createTicket(db, { ...webInput, subject: "Spamm" }, { now: NOW }).ticket.id, { now: NOW })!;
    setStatus(db, spam.id, "spam", { kind: "staff", userId: "op1" }, { now: NOW });
    const merged = confirmTicket(db, createTicket(db, { ...webInput, subject: "Unita" }, { now: NOW }).ticket.id, { now: NOW })!;
    db.update(ticket).set({ mergedIntoId: spam.id }).where(eq(ticket.id, merged.id)).run();
    const recent = Array.from({ length: 12 }, (_, i) => createTicket(db, { ...webInput, subject: `Recente ${i}` }, { now: at(i * 1000) }).ticket);
    await ask(db, smtp, "cliente@example.com", { ip: null, now: at(60_000) });
    const text = smtp.sent[0].summary.text;
    for (const x of [old, spam, merged]) expect(text).not.toContain(x.publicToken);
    expect(recent.filter((x) => text.includes(x.publicToken))).toHaveLength(10);
    expect(text).toContain(recent[11].publicToken); // the newest first
    expect(text).not.toContain(recent[0].publicToken);
  });

  it("limits 2 an hour per address and 5 an hour per IP, with the same answer and no email", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    createTicket(db, webInput, { now: NOW });
    const first = await ask(db, smtp, "cliente@example.com");
    await ask(db, smtp, "cliente@example.com");
    expect(smtp.sent).toHaveLength(2);
    const third = await ask(db, smtp, "cliente@example.com");
    expect(smtp.sent).toHaveLength(2);
    expect(shape(third)).toEqual(shape(first));
    for (let i = 0; i < 4; i++) await ask(db, smtp, `x${i}@example.com`);
    expect(count(db, "none", HOUR, NOW)).toBe(0);
    const sixth = await ask(db, smtp, "y@example.com");
    expect(shape(sixth)).toEqual(shape(first));
  });

  it("blocked addresses and the honeypot get the same answer, and no email", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    createTicket(db, webInput, { now: NOW });
    db.insert(ticketBlock).values({ id: randomUUID(), kind: "email", value: "cliente@example.com", note: "", createdAt: NOW }).run();
    const reference = await ask(db, smtp, "nessuno@example.com", { ip: null });
    expect(shape(await ask(db, smtp, "cliente@example.com", { ip: null }))).toEqual(shape(reference));
    expect(shape(await ask(db, smtp, "cliente2@example.com", { ip: null }, { website: "http://spam.example" }))).toEqual(shape(reference));
    expect(smtp.sent).toHaveLength(0);
  });

  it("needs a valid address and the antispam challenge; a sending failure still gives the same answer", async () => {
    const db = publicDb();
    const smtp = fakeSmtp();
    createTicket(db, webInput, { now: NOW });
    expect(await ask(db, smtp, "not-an-email", { ip: null })).toMatchObject({ ok: false, fieldErrors: { email: expect.any(String) } });
    expect(await requestRecovery(db, { email: "cliente@example.com" }, ctxFor(smtp))).toMatchObject({ ok: false, refresh: true });
    expect(await ask(db, smtp, "cliente@example.com", { ip: null }, { nonce: "1" })).toMatchObject({ ok: false, refresh: true });
    smtp.fail();
    const reference = await ask(db, smtp, "nessuno@example.com", { ip: null });
    const failed = await ask(db, smtp, "cliente@example.com", { ip: null });
    expect(shape(failed)).toEqual(shape(reference));
  });
});
