import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { aiRun, mailAccount, mailDraft, mailFolder, mailMessage, mailRule } from "@/db/schema";
import type { FakeFixture } from "@/server/mail/imap/fake";
import { ImapError } from "@/server/mail/imap/types";
import { createIdleManager } from "@/server/mail/idle";
import { closeImapPool } from "@/server/mail/imap/pool";
import { relocate } from "@/server/mail/sync";
import { purgeOldAiRuns, syncAllAccounts, wakeSnoozed } from "@/server/mail/sync-worker";
import { snooze } from "@/server/mail/actions";
import { subscribeMailEvents, type MailEvent } from "@/server/mail/events";
import { admin, bySubject, NOW, stored, sync, world } from "./mail-sync-kit";

const MARIO = "Mario Rossi <mario@cliente.example>";
const ME = "info@example.com";

/** A stored row as insertable values (without the columns the database fills). */
function stripRow(row: ReturnType<typeof bySubject>): typeof mailMessage.$inferInsert {
  const { folder: _folder, ...rest } = row as ReturnType<typeof bySubject> & { folder?: unknown };
  return rest as typeof mailMessage.$inferInsert;
}

const fixture = (): FakeFixture => ({
  folders: [
    {
      path: "INBOX",
      specialUse: "\\Inbox",
      messages: [
        { minutesAgo: 60, messageId: "<a@cliente.example>", from: MARIO, to: [ME], subject: "Preventivo", text: "Buongiorno,\nvorrei un preventivo." },
        {
          minutesAgo: 30 * 24 * 60,
          messageId: "<vecchia@cliente.example>",
          from: MARIO,
          to: [ME],
          subject: "Vecchia",
          flags: ["\\Seen"],
          html: "<p>Solo <b>HTML</b></p><script>alert(1)</script>",
        },
        { minutesAgo: 200 * 24 * 60, from: MARIO, subject: "Fuori finestra", text: "x" },
      ],
    },
    {
      path: "Sent",
      specialUse: "\\Sent",
      messages: [
        { minutesAgo: 30, messageId: "<b@example.com>", inReplyTo: "<a@cliente.example>", from: ME, to: [MARIO], subject: "Re: Preventivo", text: "Eccolo", flags: ["\\Seen"] },
      ],
    },
    { path: "Junk", specialUse: "\\Junk", messages: [{ minutesAgo: 5, from: "x@spam.example", subject: "Offerta", text: "spam" }] },
    { path: "Trash", specialUse: "\\Trash" },
  ],
});

async function setup(extra: Parameters<Awaited<ReturnType<typeof world>>["addAccount"]>[2] = {}) {
  const w = await world();
  const account = w.addAccount(ME, fixture(), extra);
  await sync(w, account.id);
  const state = () => w.db.select().from(mailAccount).where(eq(mailAccount.id, account.id)).get()!.syncState;
  return { ...w, ...account, state };
}

describe("first synchronization", () => {
  it("stores the window, the readable text, threads and the triage queue, without notifying", async () => {
    const w = await setup({ notifyLevel: "tutte", aiEnabled: true });
    const rows = stored(w.db, w.id);
    expect(rows.map((m) => m.subject).sort()).toEqual(["Offerta", "Preventivo", "Re: Preventivo", "Vecchia"]);

    const first = bySubject(w.db, w.id, "Preventivo");
    expect(first).toMatchObject({ folder: "inbox", bodyState: "testo", seen: false, fromAddress: "mario@cliente.example" });
    expect(first.snippet).toContain("vorrei un preventivo");
    expect(bySubject(w.db, w.id, "Re: Preventivo").threadId).toBe(first.threadId);

    const html = bySubject(w.db, w.id, "Vecchia");
    expect(html.bodyText).toContain("Solo HTML");
    expect(html.bodyText).not.toContain("alert");

    // recent mail goes to the assistant, older than the backfill does not, other folders never
    expect(first.triageStatus).toBe("da_fare");
    expect(html.triageStatus).toBe("saltato");
    expect(bySubject(w.db, w.id, "Re: Preventivo").triageStatus).toBe("saltato");
    // spam is stored without its text
    expect(bySubject(w.db, w.id, "Offerta")).toMatchObject({ folder: "junk", bodyState: "nessuno", bodyText: null });

    expect(w.pushes).toEqual([]);
    expect(w.state()).toMatchObject({ status: "ok", lastSyncAt: NOW.getTime() });
    const inbox = w.db.select().from(mailFolder).where(eq(mailFolder.path, "INBOX")).get()!;
    expect(inbox).toMatchObject({ total: 2, unread: 1 });
  });

  it("changes nothing when run again", async () => {
    const w = await setup();
    const before = stored(w.db, w.id);
    expect(await sync(w, w.id)).toMatchObject({ status: "ok", added: 0, updated: 0, removed: 0 });
    expect(stored(w.db, w.id)).toEqual(before);
  });
});

describe("later rounds", () => {
  it("adds new mail, publishes events and notifies only when the assistant will not", async () => {
    const w = await setup({ notifyLevel: "tutte", aiEnabled: false });
    const events: MailEvent[] = [];
    const stop = subscribeMailEvents((e) => events.push(e));
    w.server.deliver({ messageId: "<c@cliente.example>", from: MARIO, to: [ME], subject: "Nuova domanda", text: "Ci siete?" });
    expect(await sync(w, w.id)).toMatchObject({ added: 1 });
    stop();
    const m = bySubject(w.db, w.id, "Nuova domanda");
    expect(m.triageStatus).toBe("saltato");
    expect(events.map((e) => e.type)).toEqual(["message:new", "folder:counts", "account:sync"]);
    expect(events[0]).toMatchObject({ accountId: w.id, ids: [m.id] });
    expect(w.pushes).toEqual([{ title: "Mario Rossi", body: "Nuova domanda", url: `/posta?m=${m.id}`, tag: `mail:${m.threadId}` }]);
  });

  it.each([true, false])("follows flags and deletions (CONDSTORE %s)", async (modern) => {
    const w = await setup();
    w.server.condstore = modern;
    w.server.qresync = modern;
    await sync(w, w.id);
    const inbox = w.server.messages("INBOX");
    const quote = inbox.find((m) => m.subject === "Preventivo")!;
    const old = inbox.find((m) => m.subject === "Vecchia")!;
    w.server.setFlags("INBOX", [quote.uid], ["\\Seen", "\\Flagged"], true);
    w.server.expunge("INBOX", [old.uid]);
    await sync(w, w.id);
    expect(bySubject(w.db, w.id, "Preventivo")).toMatchObject({ seen: true, flagged: true });
    expect(stored(w.db, w.id).some((m) => m.subject === "Vecchia")).toBe(false);
  });

  it("keeps ids, triage and drafts when the folder gets a new UIDVALIDITY", async () => {
    const w = await setup();
    const before = bySubject(w.db, w.id, "Preventivo");
    w.db
      .insert(mailDraft)
      .values({ id: "d1", accountId: w.id, replyToMessageId: before.id, threadId: before.threadId, kind: "risposta", status: "bozza", createdAt: NOW, updatedAt: NOW } as typeof mailDraft.$inferInsert)
      .run();
    w.server.resetUidValidity("INBOX");
    await sync(w, w.id);
    const after = bySubject(w.db, w.id, "Preventivo");
    expect(after.id).toBe(before.id);
    expect(after.uidValidity).not.toBe(before.uidValidity);
    expect(after.triageStatus).toBe("da_fare");
    expect(stored(w.db, w.id).filter((m) => m.folder === "inbox")).toHaveLength(2);
    expect(w.db.select().from(mailDraft).get()!.replyToMessageId).toBe(before.id);
    expect(w.pushes).toEqual([]);
  });

  it("recognises a message moved by another client: same thread and triage, no new triage", async () => {
    const w = await setup({ notifyLevel: "tutte", aiEnabled: false });
    const before = bySubject(w.db, w.id, "Preventivo");
    const uid = w.server.messages("INBOX").find((m) => m.subject === "Preventivo")!.uid;
    const port = w.server.open();
    await port.move("INBOX", [uid], "Trash");
    await sync(w, w.id);
    const moved = bySubject(w.db, w.id, "Preventivo");
    expect(moved).toMatchObject({ folder: "trash", threadId: before.threadId, triageStatus: before.triageStatus });
    expect(stored(w.db, w.id).filter((m) => m.subject === "Preventivo")).toHaveLength(1);
    expect(w.pushes).toEqual([]);
  });

  it("leaves the mailbox alone while another process holds the lease", async () => {
    const w = await setup();
    w.db
      .update(mailAccount)
      .set({ syncLeaseOwner: "altro-processo", syncLeaseUntil: new Date(NOW.getTime() + 60_000) })
      .run();
    w.server.deliver({ from: MARIO, subject: "In attesa", text: "x" });
    expect(await sync(w, w.id)).toMatchObject({ status: "occupata", added: 0 });
    w.clock.now = new Date(NOW.getTime() + 5 * 60_000);
    expect(await sync(w, w.id)).toMatchObject({ status: "ok", added: 1 });
    expect(w.db.select().from(mailAccount).get()!.syncLeaseOwner).toBeNull();
  });

  it("records errors in Italian and alerts the administrators once after three failures", async () => {
    const w = await setup();
    w.server.failure = new ImapError("auth");
    for (let i = 0; i < 4; i++) expect((await sync(w, w.id)).status).toBe("errore");
    expect(w.state()).toMatchObject({ status: "errore", error: "Password rifiutata dal server", failures: 4, alerted: true });
    expect(w.state().lastSyncAt).toBe(NOW.getTime());
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0]).toMatchObject({ url: "/posta/impostazioni", tag: `mail-sync:${w.id}` });
    w.server.failure = null;
    expect((await sync(w, w.id)).status).toBe("ok");
    expect(w.state()).toEqual({ status: "ok", lastSyncAt: NOW.getTime() });
  });

  it("does nothing for a disabled mailbox", async () => {
    const w = await setup();
    w.db.update(mailAccount).set({ enabled: false }).run();
    expect((await sync(w, w.id)).status).toBe("spenta");
  });
});

describe("rules on new mail", () => {
  it("applies category, priority, read, move and no-AI, and counts the hits", async () => {
    const w = await setup({ notifyLevel: "tutte" });
    const rule = (id: string, conditions: object, actions: object) =>
      w.db
        .insert(mailRule)
        .values({ id, name: id, conditions, actions, sortOrder: 0, enabled: true, createdAt: NOW, updatedAt: NOW } as typeof mailRule.$inferInsert)
        .run();
    rule("clienti", { fromDomain: "cliente.example" }, { setCategory: "cliente", setPriority: 2 });
    rule("pubblicita", { fromAddress: "promo@negozio.example" }, { moveTo: "trash", markRead: true, skipAi: true });
    w.server.deliver({ messageId: "<d@cliente.example>", from: MARIO, subject: "Domanda", text: "x" });
    w.server.deliver({ messageId: "<e@negozio.example>", from: "promo@negozio.example", subject: "Saldi", text: "x" });
    await sync(w, w.id);

    expect(bySubject(w.db, w.id, "Domanda")).toMatchObject({ category: "cliente", priority: 2, triageSource: "regola", triageStatus: "da_fare" });
    expect(bySubject(w.db, w.id, "Saldi")).toMatchObject({ folder: "trash", seen: true, triageStatus: "saltato" });
    expect(w.server.messages("INBOX").map((m) => m.subject)).not.toContain("Saldi");
    expect(w.server.messages("Trash")).toMatchObject([{ subject: "Saldi", flags: ["\\Seen"] }]);
    expect(w.db.select().from(mailRule).where(eq(mailRule.id, "pubblicita")).get()!.hits).toBe(1);
    expect(w.pushes).toEqual([]);

    // the next round finds the moved message where the CRM already has it
    expect(await sync(w, w.id)).toMatchObject({ added: 0, removed: 0 });
  });

  it("follows a rule move on a server without UIDPLUS", async () => {
    const w = await setup();
    w.server.uidplus = false;
    w.db
      .insert(mailRule)
      .values({ id: "r", name: "r", conditions: { fromAddress: "promo@negozio.example" }, actions: { moveTo: "trash" }, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as typeof mailRule.$inferInsert)
      .run();
    w.server.deliver({ messageId: "<f@negozio.example>", from: "promo@negozio.example", subject: "Saldi", text: "x" });
    await sync(w, w.id);
    await sync(w, w.id);
    const rows = stored(w.db, w.id).filter((m) => m.subject === "Saldi");
    expect(rows).toHaveLength(1);
    expect(rows[0].folder).toBe("trash");
    expect(rows[0].uid).toBeGreaterThan(0);
  });
});

describe("review fixes", () => {
  it("retries a rule move the server refused, instead of leaving the mail in the inbox", async () => {
    const w = await setup();
    w.db
      .insert(mailRule)
      .values({ id: "r", name: "r", conditions: { fromAddress: "promo@negozio.example" }, actions: { moveTo: "trash", markRead: true }, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as typeof mailRule.$inferInsert)
      .run();
    w.server.deliver({ messageId: "<g@negozio.example>", from: "promo@negozio.example", subject: "Saldi", text: "x" });
    const open = w.deps.openImap;
    w.deps.openImap = async (account) => {
      const port = await open(account);
      return { ...port, move: async () => Promise.reject(new ImapError("altro", "rifiutato")) };
    };
    await closeImapPool();
    expect(await sync(w, w.id)).toMatchObject({ status: "errore" });
    expect(stored(w.db, w.id).filter((m) => m.subject === "Saldi")).toEqual([]);

    w.deps.openImap = open;
    await closeImapPool();
    await sync(w, w.id);
    expect(stored(w.db, w.id).filter((m) => m.subject === "Saldi")).toMatchObject([{ folder: "trash", seen: true }]);
    expect(w.server.messages("INBOX").map((m) => m.subject)).not.toContain("Saldi");
  });

  it("keeps the drafts of a message another process already stored in the destination", async () => {
    const w = await setup();
    const original = bySubject(w.db, w.id, "Preventivo");
    const trash = w.db.select().from(mailFolder).where(eq(mailFolder.specialUse, "trash")).get()!;
    // the copy another process stored in Trash, under the UID the move returned
    w.db.insert(mailMessage).values({ ...stripRow(original), id: "copia", folderId: trash.id, uid: 77, uidValidity: trash.uidValidity ?? 1 }).run();
    w.db.update(mailFolder).set({ uidValidity: trash.uidValidity ?? 1 }).where(eq(mailFolder.id, trash.id)).run();
    w.db
      .insert(mailDraft)
      .values([
        { id: "d1", accountId: w.id, replyToMessageId: original.id, threadId: original.threadId, kind: "risposta", status: "bozza", createdAt: NOW, updatedAt: NOW },
        { id: "d2", accountId: w.id, replyToMessageId: "copia", threadId: original.threadId, kind: "risposta", status: "bozza", createdAt: NOW, updatedAt: NOW },
      ] as (typeof mailDraft.$inferInsert)[])
      .run();
    relocate(w.db, original.id, { id: trash.id, uidValidity: trash.uidValidity ?? 1 }, 77);
    const rows = w.db.select().from(mailMessage).where(eq(mailMessage.folderId, trash.id)).all().filter((m) => m.subject === "Preventivo");
    expect(rows.map((m) => [m.id, m.uid])).toEqual([[original.id, 77]]);
    expect(w.db.select().from(mailDraft).all().map((d) => d.replyToMessageId)).toEqual([original.id, original.id]);
  });

  it("runs at most four rounds at a time in the process", async () => {
    const w = await world();
    const ids = Array.from({ length: 7 }, (_, i) => w.addAccount(`casella${i}@example.com`).id);
    let active = 0;
    let peak = 0;
    const open = w.deps.openImap;
    w.deps.openImap = async (account) => {
      const port = await open(account);
      return {
        ...port,
        listFolders: async () => {
          peak = Math.max(peak, ++active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
          return port.listFolders();
        },
      };
    };
    const results = await Promise.all(ids.map((id) => sync(w, id)));
    expect(results.every((r) => r.status === "ok")).toBe(true);
    expect(peak).toBeLessThanOrEqual(4);
  });
});

describe("worker steps", () => {
  it("syncs every enabled mailbox, but retries a refused password only every half hour", async () => {
    const w = await setup();
    w.server.failure = new ImapError("auth");
    await sync(w, w.id);
    await sync(w, w.id);
    expect(await syncAllAccounts(w.db, w.deps)).toBe(0);
    w.clock.now = new Date(NOW.getTime() + 31 * 60_000);
    expect(await syncAllAccounts(w.db, w.deps)).toBe(1);
  });

  it("listens with IDLE and picks up new mail at once", async () => {
    const w = await setup();
    const idle = createIdleManager(w.db, w.deps);
    idle.refresh();
    await new Promise((r) => setTimeout(r, 50));
    w.server.deliver({ messageId: "<idle@cliente.example>", from: MARIO, subject: "Subito", text: "x" });
    await expect.poll(() => stored(w.db, w.id).some((m) => m.subject === "Subito")).toBe(true);
    await idle.stop();
  });

  it("brings back snoozed messages with a push", async () => {
    const w = await setup();
    const m = bySubject(w.db, w.id, "Preventivo");
    await snooze(w.db, admin, [m.id], new Date(NOW.getTime() + 3_600_000), w.deps);
    expect(await wakeSnoozed(w.db, w.deps)).toBe(0);
    w.clock.now = new Date(NOW.getTime() + 3_700_000);
    expect(await wakeSnoozed(w.db, w.deps)).toBe(1);
    expect(bySubject(w.db, w.id, "Preventivo")).toMatchObject({ snoozedUntil: null, wokeAt: w.clock.now });
    expect(w.pushes.at(-1)).toMatchObject({ url: `/posta?m=${m.id}` });
  });

  it("removes AI logs older than six months", async () => {
    const w = await world();
    const run = (id: string, daysAgo: number) =>
      w.db
        .insert(aiRun)
        .values({ id, kind: "smistamento", model: "m", status: "ok", createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000) } as typeof aiRun.$inferInsert)
        .run();
    run("vecchio", 181);
    run("recente", 10);
    expect(purgeOldAiRuns(w.db, NOW)).toBe(1);
  });
});
