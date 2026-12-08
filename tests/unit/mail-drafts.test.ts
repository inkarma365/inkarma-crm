import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { aiRun, mailAccount, mailDraft, mailFolder, mailMessage, user } from "@/db/schema";
import { setAccountAccess } from "@/server/mail/accounts";
import {
  approveDraft,
  cancelSend,
  createDraft,
  discardDraft,
  getDraft,
  listDrafts,
  retrySend,
  STALE_DRAFT,
  updateDraft,
} from "@/server/mail/drafts";
import { runSendTick } from "@/server/mail/drafts-worker";
import { updateSettings } from "@/server/settings";
import {
  admin,
  assistant,
  DAY,
  draftRow,
  fakeSmtp,
  later,
  NOW,
  operator,
  outsider,
  secretsKey,
  setup,
  stubImap,
  tempDataDir,
} from "./mail-drafts-kit";

tempDataDir();
const at = { now: NOW };
const person = (name: string, address: string) => ({ name, address });

function ready() {
  const kit = setup();
  const original = kit.message();
  const draft = createDraft(kit.db, operator, { accountId: kit.info, kind: "risposta", replyToMessageId: original }, at);
  const written = updateDraft(kit.db, operator, draft.id, draft.version, { body: "Buongiorno, volentieri." }, at);
  return { ...kit, original, draft: written };
}

const tick = (db: ReturnType<typeof setup>["db"], now: Date, smtp = fakeSmtp(), imap = stubImap()) =>
  runSendTick(db, { now: () => now, smtp: smtp.port, openImap: imap.openImap, secretsKey, env: {} });

describe("new drafts", () => {
  it("replies to Reply-To, else From, with «Re: » once", () => {
    const { db, info, message } = setup();
    const plain = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: message({ subject: "R: Re: Sito" }) });
    expect(plain.to).toEqual([person("Mario Rossi", "mario@cliente.example")]);
    expect(plain.subject).toBe("Re: Sito");
    expect(plain.status).toBe("bozza");
    expect(plain.original?.fromAddress).toBe("mario@cliente.example");
    expect(plain.quote).toContain("> Buongiorno, vorrei un preventivo.");

    const replyTo = message({ replyTo: [person("Ufficio", "ufficio@cliente.example")] });
    const other = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: replyTo });
    expect(other.to).toEqual([person("Ufficio", "ufficio@cliente.example")]);
  });

  it("reply-all adds To and Cc without our own mailboxes", () => {
    const { db, info, message } = setup();
    const original = message({
      to: [person("", "info@example.com"), person("Anna", "anna@cliente.example")],
      cc: [person("", "support@example.com"), person("Luca", "luca@studio.example"), person("", "mario@cliente.example")],
    });
    const draft = createDraft(db, operator, { accountId: info, kind: "risposta_tutti", replyToMessageId: original });
    expect(draft.to.map((a) => a.address)).toEqual(["mario@cliente.example", "anna@cliente.example"]);
    expect(draft.cc.map((a) => a.address)).toEqual(["luca@studio.example"]);
  });

  it("answering our own sent message writes to the same people", () => {
    const { db, info, message } = setup();
    const sent = message({ folder: "sent", fromAddress: "info@example.com", to: [person("Anna", "anna@cliente.example")] });
    const draft = createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: sent });
    expect(draft.to.map((a) => a.address)).toEqual(["anna@cliente.example"]);
  });

  it("forwards without recipients, with the original's attachments but not inline images", () => {
    const { db, info, message } = setup();
    const original = message({
      subject: "Fwd: Contratto",
      attachments: [
        { partId: "2", filename: "contratto.pdf", mime: "application/pdf", size: 10, inline: false },
        { partId: "3", filename: "logo.png", mime: "image/png", size: 10, inline: true, cid: "logo" },
      ],
    });
    const draft = createDraft(db, operator, { accountId: info, kind: "inoltro", replyToMessageId: original });
    expect(draft.to).toEqual([]);
    expect(draft.subject).toBe("I: Contratto");
    expect(draft.attachments).toMatchObject([{ source: "inoltro", partId: "2", messageId: original, filename: "contratto.pdf" }]);
  });

  it("is limited to the mailboxes of the user", () => {
    const { db, info, support, message } = setup();
    const foreign = message({ accountId: support });
    expect(() => createDraft(db, operator, { accountId: support, kind: "nuova" })).toThrow("Casella non trovata");
    expect(() => createDraft(db, operator, { accountId: info, kind: "risposta", replyToMessageId: foreign })).toThrow(
      "Messaggio non trovato",
    );
    const mine = createDraft(db, operator, { accountId: info, kind: "nuova" });
    expect(() => getDraft(db, outsider, mine.id)).toThrow("Bozza non trovata");
    expect(() => approveDraft(db, outsider, mine.id, mine.version)).toThrow("Bozza non trovata");
    expect(listDrafts(db, outsider)).toEqual([]);
  });
});

describe("editing", () => {
  it("refuses a stale version and does not bump it for an unchanged save", () => {
    const { db, draft } = ready();
    const same = updateDraft(db, operator, draft.id, draft.version, { body: draft.body });
    expect(same.version).toBe(draft.version);
    const next = updateDraft(db, operator, draft.id, draft.version, { subject: "Altro" });
    expect(next.version).toBe(draft.version + 1);
    expect(() => updateDraft(db, admin, draft.id, draft.version, { body: "tardi" })).toThrow(STALE_DRAFT);
    expect(() => approveDraft(db, operator, draft.id, draft.version)).toThrow(STALE_DRAFT);
  });

  it("says when a person changed an AI draft, until the assistant writes it again", () => {
    const { db, draft } = ready();
    db.insert(aiRun).values({ id: "run1", kind: "bozza", model: "x/y", status: "ok", costUsd: 0.004, createdAt: NOW }).run();
    db.update(mailDraft).set({ origin: "ai", status: "da_approvare", aiRunId: "run1" }).where(eq(mailDraft.id, draft.id)).run();
    expect(getDraft(db, operator, draft.id)).toMatchObject({ editedByUser: false, costUsd: 0.004 });
    const edited = updateDraft(db, operator, draft.id, draft.version, { body: "Mio testo" });
    expect(edited).toMatchObject({ editedByUser: true, status: "da_approvare", origin: "ai" });
    db.update(mailDraft).set({ aiRunId: "run2" }).where(eq(mailDraft.id, draft.id)).run();
    expect(getDraft(db, operator, draft.id).editedByUser).toBe(false);
  });

  it("does not touch a draft while the assistant is writing", () => {
    const { db, draft } = ready();
    db.update(mailDraft).set({ status: "generazione" }).where(eq(mailDraft.id, draft.id)).run();
    expect(() => updateDraft(db, operator, draft.id, draft.version, { body: "x" })).toThrow("assistente sta scrivendo");
    expect(() => approveDraft(db, operator, draft.id, draft.version)).toThrow("assistente sta scrivendo");
  });

  it("discards", async () => {
    const { db, draft } = ready();
    await discardDraft(db, operator, draft.id);
    expect(draftRow(db, draft.id).status).toBe("scartata");
    expect(listDrafts(db, operator)).toEqual([]);
    expect(() => updateDraft(db, operator, draft.id, draft.version + 1, { body: "x" })).toThrow("scartata");
  });
});

describe("the iron rule: nothing leaves without a person's approval", () => {
  it.each(["bozza", "da_approvare", "generazione", "errore", "scartata"] as const)(
    "never sends a draft in `%s`, even with a past send time and an approver written on it",
    async (status) => {
      const { db, draft } = ready();
      db.update(mailDraft)
        .set({ status, sendAt: later(-DAY), approvedById: "op", approvedAt: later(-DAY) })
        .where(eq(mailDraft.id, draft.id))
        .run();
      const smtp = fakeSmtp();
      await tick(db, later(DAY), smtp);
      expect(smtp.sent).toEqual([]);
      expect(draftRow(db, draft.id).status).toBe(status);
    },
  );

  it("never sends a `programmata` row without an approver", async () => {
    const { db, draft } = ready();
    db.update(mailDraft).set({ status: "programmata", sendAt: later(-DAY) }).where(eq(mailDraft.id, draft.id)).run();
    const smtp = fakeSmtp();
    expect(await tick(db, later(DAY), smtp)).toEqual({ claimed: 0 });
    expect(smtp.sent).toEqual([]);
  });

  it("refuses an approval by the assistant or by a disabled user", () => {
    const { db, draft } = ready();
    expect(() => approveDraft(db, assistant, draft.id, draft.version)).toThrow("Operazione non consentita");
    db.update(user).set({ banned: true }).where(eq(user.id, "op")).run();
    expect(() => approveDraft(db, operator, draft.id, draft.version)).toThrow("Operazione non consentita");
  });

  it("schedules after the undo window and sends only then, once", async () => {
    const { db, draft } = ready();
    const approved = approveDraft(db, operator, draft.id, draft.version, at);
    expect(approved).toMatchObject({ status: "programmata", approvedById: "op", approvedAt: NOW, sendAt: later(10_000) });
    const smtp = fakeSmtp();
    await tick(db, later(9_000), smtp);
    expect(smtp.sent).toHaveLength(0);
    await Promise.all([tick(db, later(11_000), smtp), tick(db, later(11_000), smtp)]);
    await tick(db, later(60_000), smtp);
    expect(smtp.sent).toHaveLength(1);
    expect(draftRow(db, draft.id)).toMatchObject({ status: "inviata", attempts: 1 });
  });

  it("takes a chosen time, not one in the past", () => {
    const { db, draft } = ready();
    expect(() => approveDraft(db, operator, draft.id, draft.version, { ...at, sendAt: later(-DAY) })).toThrow("orario futuro");
    const approved = approveDraft(db, operator, draft.id, draft.version, { ...at, sendAt: later(DAY) });
    expect(approved.sendAt).toEqual(later(DAY));
  });

  it("must be cancelled before any change, and the change leaves it unapproved", () => {
    const { db, draft } = ready();
    const approved = approveDraft(db, operator, draft.id, draft.version, at);
    expect(() => updateDraft(db, operator, draft.id, approved.version, { body: "x" })).toThrow("annullalo prima");
    const cancelled = cancelSend(db, operator, draft.id, { now: later(5_000) });
    expect(cancelled).toMatchObject({ status: "bozza", approvedById: null, approvedAt: null, sendAt: null });
    const edited = updateDraft(db, operator, draft.id, cancelled.version, { body: "Nuovo testo" });
    expect(edited).toMatchObject({ status: "bozza", approvedById: null, sendAt: null });
  });

  it("can be cancelled past its time while the worker has not taken it, never once it has", () => {
    const { db, draft } = ready();
    approveDraft(db, operator, draft.id, draft.version, at);
    expect(cancelSend(db, operator, draft.id, { now: later(10_000) }).status).toBe("bozza");
    const again = draftRow(db, draft.id);
    approveDraft(db, operator, draft.id, again.version, at);
    db.update(mailDraft).set({ status: "in_invio" }).where(eq(mailDraft.id, draft.id)).run();
    expect(() => cancelSend(db, operator, draft.id, { now: later(10_000) })).toThrow("Troppo tardi");
    expect(draftRow(db, draft.id).status).toBe("in_invio");
  });

  it("refuses what cannot be sent", () => {
    const { db, info, draft } = ready();
    const approve = (v = draft.version) => approveDraft(db, operator, draft.id, v);
    db.update(mailDraft).set({ to: [] }).where(eq(mailDraft.id, draft.id)).run();
    expect(() => approve()).toThrow("almeno un destinatario");
    db.update(mailDraft).set({ to: [person("", "non-valido")] }).where(eq(mailDraft.id, draft.id)).run();
    expect(() => approve()).toThrow("Indirizzo non valido");
    db.update(mailDraft).set({ to: [person("", "a@cliente.example")], body: "  \n " }).where(eq(mailDraft.id, draft.id)).run();
    expect(() => approve()).toThrow("Scrivi il testo");
    db.update(mailDraft)
      .set({ body: "ok", attachments: [{ id: "a", filename: "big", mime: "x/y", size: 3 * 1024 * 1024, source: "inoltro" }] })
      .where(eq(mailDraft.id, draft.id))
      .run();
    updateSettings(db, { mail: { maxAttachmentsMb: 2 } });
    expect(() => approve()).toThrow("limite di 2 MB");
    db.update(mailDraft).set({ attachments: [] }).where(eq(mailDraft.id, draft.id)).run();
    db.update(mailAccount).set({ enabled: false }).where(eq(mailAccount.id, info)).run();
    expect(() => approve()).toThrow("disattivata");
  });

  it("needs access to the mailbox the quoted original comes from", () => {
    const { db, info, support, message } = setup();
    const foreign = message({ accountId: support });
    const draft = createDraft(db, admin, { accountId: info, kind: "risposta", replyToMessageId: foreign, body: "ciao" });
    expect(getDraft(db, operator, draft.id)).toMatchObject({ original: null, quote: "" });
    expect(() => approveDraft(db, operator, draft.id, draft.version)).toThrow("Casella non trovata");
  });
});

describe("failed sends", () => {
  it("keeps the approver on retry and records who retried", async () => {
    const { db, draft } = ready();
    approveDraft(db, operator, draft.id, draft.version, at);
    await tick(db, later(20_000), fakeSmtp(() => new Error("connect ECONNREFUSED smtp.example.com")));
    const failed = getDraft(db, operator, draft.id);
    expect(failed).toMatchObject({ status: "errore", attempts: 1, error: "Invio non riuscito. Riprova tra poco." });
    const retried = retrySend(db, admin, draft.id, { now: later(30_000) });
    expect(retried).toMatchObject({ status: "programmata", approvedById: "op", sendAt: later(30_000), retriedById: "admin" });
    const smtp = fakeSmtp();
    await tick(db, later(31_000), smtp);
    expect(smtp.sent[0].messageId).toBe(failed.sentMessageId);
    expect(draftRow(db, draft.id)).toMatchObject({ status: "inviata", attempts: 2, error: null });
  });

  it("drops the approval when the failed draft is changed", async () => {
    const { db, draft } = ready();
    approveDraft(db, operator, draft.id, draft.version, at);
    await tick(db, later(20_000), fakeSmtp(() => new Error("boom")));
    const failed = getDraft(db, operator, draft.id);
    const edited = updateDraft(db, operator, draft.id, failed.version, { body: "Corretto" });
    expect(edited).toMatchObject({ status: "bozza", approvedById: null, error: null, sentMessageId: null });
    expect(() => retrySend(db, operator, draft.id)).toThrow("Non c'è un invio da riprovare");
  });

  it("asks for a new approval when the approver lost the mailbox", async () => {
    const { db, info, draft } = ready();
    approveDraft(db, operator, draft.id, draft.version, at);
    setAccountAccess(db, admin, info, []);
    const smtp = fakeSmtp();
    await tick(db, later(20_000), smtp);
    expect(smtp.sent).toEqual([]);
    expect(draftRow(db, draft.id)).toMatchObject({ status: "errore", approvedById: null });
    expect(() => retrySend(db, admin, draft.id)).toThrow("approvala di nuovo");
  });
});

describe("the approval desk", () => {
  it("lists the most important originals first, with the original", () => {
    const { db, info, message } = setup();
    const make = (priority: 1 | 3, minutes: number) => {
      const draft = createDraft(
        db,
        operator,
        { accountId: info, kind: "risposta", replyToMessageId: message({ priority }) },
        { now: later(minutes * 60_000) },
      );
      db.update(mailDraft).set({ status: "da_approvare", origin: "ai" }).where(eq(mailDraft.id, draft.id)).run();
      return draft.id;
    };
    const normal = make(1, 0);
    const urgent = make(3, 1);
    const list = listDrafts(db, operator, { status: "da_approvare" });
    expect(list.map((d) => d.id)).toEqual([urgent, normal]);
    expect(list[0].original).toMatchObject({ priority: 3, bodyText: null });
    expect(list[0].account.email).toBe("info@example.com");
    expect(db.select().from(mailMessage).all()).toHaveLength(2);
    expect(db.select().from(mailFolder).all().length).toBeGreaterThan(0);
  });
});
