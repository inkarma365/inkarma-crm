import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { customer, mailDraft, mailFeedback, mailFolder, mailMessage } from "@/db/schema";
import { archive, deleteForever, markNotSpam, markRead, markSpam, moveTo, setFlagged, setTriageOverride, snooze, trash } from "@/server/mail/actions";
import { getCustomerContext } from "@/server/mail/customer-context";
import type { FakeFixture, FakeMessage } from "@/server/mail/imap/fake";
import { ImapError } from "@/server/mail/imap/types";
import { MailNotFoundError } from "@/server/mail/message-access";
import { getCounts, getThread, listMessages, suggestRecipients, type ListParams } from "@/server/mail/queries";
import { subscriptionStats } from "@/server/mail/subscriptions-stats";
import { admin, bySubject, grant, NOW, operator, stored, sync, world, type World } from "./mail-sync-kit";

const ME = "info@example.com";
const OTHER = "contabilita@example.com";
const MARIO = "Mario Rossi <mario@cliente.example>";
const day = 24 * 60;

const mail = (subject: string, minutesAgo: number, extra: Partial<FakeMessage> = {}): FakeMessage => ({
  subject,
  minutesAgo,
  messageId: `<${subject.replace(/\W+/g, "-")}@cliente.example>`,
  from: MARIO,
  to: [ME],
  text: `Testo di ${subject}`,
  ...extra,
});

const fixture = (): FakeFixture => ({
  folders: [
    {
      path: "INBOX",
      specialUse: "\\Inbox",
      messages: [
        mail("Preventivo sito", 3 * day, { flags: ["\\Seen"] }),
        mail("Re: Preventivo sito", 60, {
          messageId: "<r2@cliente.example>",
          inReplyTo: "<ours@example.com>",
          text: "Va bene, procediamo con il preventivo",
          attachments: [{ filename: "pagine.pdf", mime: "application/pdf", text: "%PDF" }],
        }),
        mail("Fattura di novembre", 120, { from: "Studio Verdi <fatture@studio.example>", flags: ["\\Flagged"] }),
        mail("Newsletter di dicembre", 30, {
          from: "News <news@lista.example>",
          headers: { "List-Id": "<news.lista.example>", "List-Unsubscribe": "<mailto:stop@lista.example>" },
        }),
      ],
    },
    {
      path: "Sent",
      specialUse: "\\Sent",
      messages: [
        mail("Re: Preventivo sito", 2 * day, { messageId: "<ours@example.com>", inReplyTo: "<Preventivo-sito@cliente.example>", from: ME, to: [MARIO] }),
        mail("Proposta logo", 6 * day, { messageId: "<logo@example.com>", from: ME, to: ["Paolo Neri <paolo@neri.example>"] }),
        mail("Appena inviata", 60, { messageId: "<fresh@example.com>", from: ME, to: ["Paolo Neri <paolo@neri.example>"] }),
      ],
    },
    { path: "Junk", specialUse: "\\Junk", messages: [mail("Hai vinto", 10, { from: "x@spam.example" })] },
    { path: "Trash", specialUse: "\\Trash" },
    { path: "Clienti", messages: [] },
  ],
});

async function setup() {
  const w = await world();
  const main = w.addAccount(ME, fixture());
  const other = w.addAccount(OTHER, {
    folders: [{ path: "INBOX", specialUse: "\\Inbox", messages: [mail("F24 in scadenza", 15, { to: [OTHER] })] }],
  });
  await sync(w, main.id);
  await sync(w, other.id);
  const get = (subject: string) => bySubject(w.db, main.id, subject);
  const list = (params: ListParams = {}, user: typeof admin | typeof operator = admin) => listMessages(w.db, user, params, w.clock.now);
  const subjects = (params: ListParams = {}) => list(params).items.map((i) => i.subject);
  const inboxMessage = (subject: string) => stored(w.db, main.id).find((m) => m.subject === subject && m.folder === "inbox")!;
  return { ...w, main, other, get, list, subjects, inboxMessage };
}

const set = (w: World, id: string, values: Partial<typeof mailMessage.$inferInsert>) =>
  w.db.update(mailMessage).set(values).where(eq(mailMessage.id, id)).run();

function draft(w: World, accountId: string, threadId: string | null, status: "da_approvare" | "bozza" | "programmata" | "inviata") {
  w.db
    .insert(mailDraft)
    .values({ id: `d-${status}`, accountId, threadId, kind: "risposta", status, createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert)
    .run();
}

describe("listMessages", () => {
  it("groups the unified inbox by thread, newest first", async () => {
    const w = await setup();
    const { items, nextCursor } = w.list();
    expect(items.map((i) => i.subject)).toEqual(["F24 in scadenza", "Newsletter di dicembre", "Re: Preventivo sito", "Fattura di novembre"]);
    expect(nextCursor).toBeNull();
    const thread = items[2];
    expect(thread).toMatchObject({ threadCount: 3, seen: false, hasAttachments: true, hasDraft: false });
    expect(thread.ids).toHaveLength(2); // the two in the inbox
    expect(thread.account).toMatchObject({ name: "info", color: "indaco" });
    expect(w.subjects({ accountId: w.other.id })).toEqual(["F24 in scadenza"]);
  });

  it("shows operators only their mailboxes and refuses the others", async () => {
    const w = await setup();
    expect(w.list({}, operator).items).toEqual([]);
    expect(() => w.list({ accountId: w.main.id }, operator)).toThrow(MailNotFoundError);
    grant(w.db, w.other.id);
    expect(w.list({}, operator).items.map((i) => i.subject)).toEqual(["F24 in scadenza"]);
    const folder = w.db.select().from(mailFolder).where(eq(mailFolder.accountId, w.main.id)).get()!;
    expect(() => w.list({ folderId: folder.id }, operator)).toThrow(MailNotFoundError);
    await expect(getThread(w.db, operator, w.get("Fattura di novembre").id, w.deps)).rejects.toThrow(MailNotFoundError);
  });

  it("filters every view", async () => {
    const w = await setup();
    const reply = w.inboxMessage("Re: Preventivo sito");
    set(w, reply.id, { priority: 3, needsReply: true, category: "cliente" });
    set(w, w.get("Fattura di novembre").id, { category: "phishing" });
    draft(w, w.main.id, reply.threadId, "da_approvare");

    expect(w.subjects({ view: "importanti" })).toEqual(["Re: Preventivo sito"]);
    expect(w.subjects({ view: "rispondere" })).toEqual(["Re: Preventivo sito"]);
    expect(w.subjects({ view: "approvare" })).toEqual(["Re: Preventivo sito"]);
    expect(w.list({ view: "approvare" }).items[0].hasDraft).toBe(true);
    expect(w.subjects({ view: "stella" })).toEqual(["Fattura di novembre"]);
    expect(w.subjects({ view: "newsletter" })).toEqual(["Newsletter di dicembre"]);
    expect(w.subjects({ view: "spam" })).toEqual(["Hai vinto", "Fattura di novembre"]);
    // follow-up: ours, older than the follow-up days, nothing after it
    expect(w.subjects({ view: "attesa" })).toEqual(["Proposta logo"]);
    // an out-of-office in the same thread is not the answer: a person's reply is
    const logo = w.get("Proposta logo");
    const invoice = w.get("Fattura di novembre");
    set(w, invoice.id, { threadId: logo.threadId, receivedAt: new Date(NOW.getTime() - 60_000), isAutomated: true });
    expect(w.subjects({ view: "attesa" })).toEqual(["Proposta logo"]);
    set(w, invoice.id, { isAutomated: false });
    expect(w.subjects({ view: "attesa" })).toEqual([]);
    set(w, invoice.id, { threadId: invoice.threadId, receivedAt: invoice.receivedAt });

    await snooze(w.db, admin, [reply.id], new Date(NOW.getTime() + 3_600_000), w.deps);
    expect(w.subjects({ view: "rimandate" })).toEqual(["Re: Preventivo sito"]);
    expect(w.subjects()).not.toContain("Re: Preventivo sito");
    expect(w.subjects({ view: "importanti" })).toEqual([]);
    // a snoozed email waiting for approval stays in the queue
    expect(w.subjects({ view: "approvare" })).toEqual(["Re: Preventivo sito"]);

    // snoozed means gone from every view, starred ones and suspected spam included
    await snooze(w.db, admin, [w.get("Fattura di novembre").id], new Date(NOW.getTime() + 3_600_000), w.deps);
    expect(w.subjects({ view: "stella" })).toEqual([]);
    expect(w.subjects({ view: "spam" })).toEqual(["Hai vinto"]);
  });

  it("pages without repeating or skipping, also by importance and with equal times", async () => {
    const w = await setup();
    const same = new Date(NOW.getTime() - 60_000);
    const inbox = stored(w.db, w.main.id).filter((m) => m.folder === "inbox");
    for (const [i, m] of inbox.entries()) set(w, m.id, { receivedAt: same, priority: i % 2 ? 2 : null });
    for (const sort of ["data", "importanza"] as const) {
      const all = w.list({ sort }).items.map((i) => i.id);
      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const page = w.list({ sort, limit: 1, cursor });
        paged.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(paged).toEqual(all);
      expect(new Set(paged).size).toBe(paged.length);
    }
    expect(w.list({ sort: "importanza" }).items[0].priority).toBe(2);
    expect(w.list({ cursor: "non valido" }).items.length).toBeGreaterThan(0);
  });

  it("searches words and operators across folders, but not spam", async () => {
    const w = await setup();
    expect(w.subjects({ query: "procediamo" })).toEqual(["Re: Preventivo sito"]);
    expect(w.subjects({ query: "oggetto:logo" })).toEqual(["Proposta logo"]);
    expect(w.subjects({ query: "da:studio" })).toEqual(["Fattura di novembre"]);
    expect(w.subjects({ query: "a:paolo" })).toEqual(["Appena inviata", "Proposta logo"]);
    expect(w.subjects({ query: "ha:allegati" })).toEqual(["Re: Preventivo sito"]);
    expect(w.subjects({ query: "è:stella" })).toEqual(["Fattura di novembre"]);
    expect(w.subjects({ query: "dopo:2026-12-08 newsletter" })).toEqual(["Newsletter di dicembre"]);
    expect(w.subjects({ query: "prima:2026-12-01" })).toEqual([]);
    expect(w.subjects({ query: "vinto" })).toEqual([]);
    expect(w.subjects({ query: '" OR ( *' })).toEqual([]);
  });
});

describe("getThread and getCounts", () => {
  it("returns the conversation oldest first with text and flags, marking nothing", async () => {
    const w = await setup();
    const thread = await getThread(w.db, admin, w.inboxMessage("Re: Preventivo sito").id, w.deps);
    expect(thread.messages.map((m) => m.folderUse)).toEqual(["inbox", "sent", "inbox"]);
    expect(thread.messages[2]).toMatchObject({ seen: false, hasHtml: false, showImages: false });
    expect(thread.messages[2].attachments[0]).toMatchObject({ filename: "pagine.pdf" });
    expect(thread.account.email).toBe(ME);
    expect(w.inboxMessage("Re: Preventivo sito").seen).toBe(false);
    // a message stored without text gets it when opened
    const junk = await getThread(w.db, admin, w.get("Hai vinto").id, w.deps);
    expect(junk.messages[0].bodyText).toContain("Testo di Hai vinto");
  });

  it("counts views, mailboxes, folders and the badge", async () => {
    const w = await setup();
    const reply = w.inboxMessage("Re: Preventivo sito");
    set(w, reply.id, { priority: 3 });
    draft(w, w.main.id, reply.threadId, "da_approvare");
    draft(w, w.main.id, null, "programmata");
    draft(w, w.main.id, null, "inviata");
    // a composer opened and closed without typing: not listed in «Bozze», so not counted either
    w.db
      .insert(mailDraft)
      .values({ id: "d-vuota", accountId: w.main.id, threadId: null, kind: "nuova", status: "bozza", createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert)
      .run();
    const counts = getCounts(w.db, admin, w.clock.now);
    expect(counts.views).toMatchObject({ arrivo: 4, approvare: 1, bozze: 1, importanti: 1, attesa: 1, stella: 1, newsletter: 1, spam: 1 });
    expect(counts).toMatchObject({ urgentUnread: 1, importantUnread: 0, badge: 2 });
    expect(counts.accounts.map((a) => [a.name, a.unread, a.status])).toEqual([
      ["info", 3, "ok"],
      ["contabilita", 1, "ok"],
    ]);
    expect(counts.accounts[0].folders.map((f) => f.specialUse)).toEqual(["inbox", "sent", "junk", "trash", "altro"]);
    expect(getCounts(w.db, operator).accounts).toEqual([]);
  });
});

describe("actions", () => {
  it("marks read and stars on the server, then in the CRM", async () => {
    const w = await setup();
    const m = w.get("Fattura di novembre");
    expect(await markRead(w.db, admin, [m.id], true, w.deps)).toEqual({ ok: [m.id], failed: [] });
    await setFlagged(w.db, admin, [m.id], false, w.deps);
    expect(w.get("Fattura di novembre")).toMatchObject({ seen: true, flagged: false });
    expect(w.main.server.messages("INBOX").find((x) => x.subject === m.subject)!.flags).toEqual(["\\Seen"]);
  });

  it("changes nothing in the CRM when the server fails", async () => {
    const w = await setup();
    const m = w.get("Fattura di novembre");
    w.main.server.failure = new ImapError("unreachable");
    const result = await markRead(w.db, admin, [m.id], true, w.deps);
    expect(result).toEqual({ ok: [], failed: [{ id: m.id, error: new ImapError("unreachable").message }] });
    expect(w.get("Fattura di novembre").seen).toBe(false);
  });

  it("works across mailboxes and reports what the user may not touch", async () => {
    const w = await setup();
    grant(w.db, w.other.id);
    const mine = bySubject(w.db, w.other.id, "F24 in scadenza");
    const theirs = w.get("Fattura di novembre");
    const result = await markRead(w.db, operator, [mine.id, theirs.id], true, w.deps);
    expect(result.ok).toEqual([mine.id]);
    expect(result.failed).toEqual([{ id: theirs.id, error: "Messaggio non trovato" }]);
  });

  it("archives (creating the folder), bins, moves and deletes for good", async () => {
    const w = await setup();
    const invoice = w.get("Fattura di novembre");
    const ours = w.get("Proposta logo");
    expect((await archive(w.db, admin, [invoice.id, ours.id], w.deps)).ok).toHaveLength(2);
    expect(w.main.server.hasFolder("Archive")).toBe(true);
    expect(w.get("Fattura di novembre")).toMatchObject({ id: invoice.id, folder: "archive" });
    expect(w.get("Proposta logo").folder).toBe("sent");

    expect((await deleteForever(w.db, admin, [invoice.id], w.deps)).failed[0].error).toMatch(/Cestino/);
    await trash(w.db, admin, [invoice.id], w.deps);
    expect(w.get("Fattura di novembre").folder).toBe("trash");
    expect((await deleteForever(w.db, admin, [invoice.id], w.deps)).ok).toEqual([invoice.id]);
    expect(stored(w.db, w.main.id).some((m) => m.id === invoice.id)).toBe(false);
    expect(w.main.server.messages("Trash")).toEqual([]);

    const clients = w.db.select().from(mailFolder).where(eq(mailFolder.path, "Clienti")).get()!;
    const news = w.get("Newsletter di dicembre");
    await moveTo(w.db, admin, [news.id], clients.id, w.deps);
    expect(w.main.server.messages("Clienti")).toHaveLength(1);
    const f24 = bySubject(w.db, w.other.id, "F24 in scadenza");
    expect((await moveTo(w.db, admin, [f24.id], clients.id, w.deps)).failed).toEqual([{ id: f24.id, error: "Cartella non trovata" }]);
    // the next round finds everything where the CRM already has it
    expect(await sync(w, w.main.id)).toMatchObject({ added: 0, removed: 0 });
  });

  it("records corrections and moves spam both ways", async () => {
    const w = await setup();
    const m = w.get("Fattura di novembre");
    await markSpam(w.db, admin, [m.id], w.deps);
    expect(w.get("Fattura di novembre")).toMatchObject({ folder: "junk", category: "spam", triageSource: "utente", triageStatus: "saltato" });
    await markNotSpam(w.db, admin, [m.id], w.deps);
    expect(w.get("Fattura di novembre")).toMatchObject({ folder: "inbox", category: "altro", priority: 1 });
    await setTriageOverride(w.db, admin, [m.id], { category: "amministrazione", priority: 2 }, w.deps);
    const feedback = w.db.select().from(mailFeedback).all();
    expect(feedback.map((f) => f.after)).toEqual([
      { category: "spam", priority: 0, isSpam: true },
      { category: "altro", priority: 1, isSpam: false },
      { category: "amministrazione", priority: 2, isSpam: false },
    ]);
  });

  it("refuses to snooze into the past", async () => {
    const w = await setup();
    await expect(snooze(w.db, admin, [w.get("Fattura di novembre").id], new Date(NOW.getTime() - 1), w.deps)).rejects.toThrow(/futuro/);
  });
});

describe("recipients, customers and subscriptions", () => {
  it("suggests customers first, then who the mailboxes wrote with", async () => {
    const w = await setup();
    w.db
      .insert(customer)
      .values({ id: "c1", kind: "azienda", name: "Paola Verdi", companyName: "Verdi Srl", email: "paola@verdi.example", createdAt: NOW, updatedAt: NOW } as typeof customer.$inferInsert)
      .run();
    expect(suggestRecipients(w.db, admin, "pa").map((s) => [s.address, s.source])).toEqual([
      ["paola@verdi.example", "cliente"],
      ["paolo@neri.example", "posta"],
    ]);
    expect(suggestRecipients(w.db, operator, "paolo")).toEqual([]);
    expect(suggestRecipients(w.db, admin, " ")).toEqual([]);
    expect(getCustomerContext(w.db, "PAOLA@verdi.example", NOW)?.customer.name).toBeTruthy();
    expect(getCustomerContext(w.db, "nessuno@altrove.example", NOW)).toBeNull();
  });

  it("describes the bulk senders", async () => {
    const w = await setup();
    expect(subscriptionStats(w.db, admin, { now: NOW })).toMatchObject([
      { accountId: w.main.id, key: "news.lista.example", count30: 1, count90: 1, readRate: 0, methods: { mailto: { to: "stop@lista.example" } } },
    ]);
    expect(subscriptionStats(w.db, operator, { now: NOW })).toEqual([]);
    // moved to spam: not a subscription to suggest (unsubscribing would be refused there anyway)
    const junk = w.db.select().from(mailFolder).where(eq(mailFolder.specialUse, "junk")).all().find((f) => f.accountId === w.main.id)!;
    set(w, w.get("Newsletter di dicembre").id, { folderId: junk.id });
    expect(subscriptionStats(w.db, admin, { now: NOW })).toEqual([]);
  });
});
