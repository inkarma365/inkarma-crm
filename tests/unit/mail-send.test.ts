import { existsSync, readdirSync, readFileSync, utimesSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { mailAccount, mailDraft, mailFolder, mailMessage } from "@/db/schema";
import { approveDraft, createDraft, discardDraft, getDraft } from "@/server/mail/drafts";
import {
  APPEND_FAILED,
  failInterruptedSends,
  INTERRUPTED,
  NO_SENT_FOLDER,
  purgeOldDrafts,
  runSendTick,
  type SendDeps,
} from "@/server/mail/drafts-worker";
import { replyHeaders } from "@/server/mail/send/compose";
import { draftUploadsDir } from "@/server/mail/send/files";
import { getSmtpPort, nodemailerSmtp, outboxSmtp, smtpErrorMessage, smtpOptionsFor } from "@/server/mail/send/smtp";
import { saveUpload } from "@/server/mail/uploads";
import { DAY, draftRow, fakeSmtp, later, NOW, operator, secretsKey, setup, stubImap, tempDataDir } from "./mail-drafts-kit";

const dataDir = tempDataDir();
const person = (name: string, address: string) => ({ name, address });

type Kit = ReturnType<typeof setup>;

function compose(kit: Kit, kind: "nuova" | "risposta" | "risposta_tutti" | "inoltro", extra: object = {}, original?: string) {
  return createDraft(
    kit.db,
    operator,
    {
      accountId: kit.info,
      kind,
      ...(original ? { replyToMessageId: original } : {}),
      body: "Buongiorno,\necco la risposta.",
      ...extra,
    },
    { now: NOW },
  );
}

async function send(kit: Kit, id: string, deps: Partial<SendDeps> = {}) {
  const smtp = fakeSmtp();
  const imap = stubImap();
  const version = draftRow(kit.db, id).version;
  approveDraft(kit.db, operator, id, version, { now: NOW });
  await runSendTick(kit.db, {
    now: () => later(20_000),
    smtp: smtp.port,
    openImap: imap.openImap,
    secretsKey,
    env: {},
    ...deps,
  });
  const mail = smtp.sent[0];
  const raw = mail?.raw.toString("utf8") ?? "";
  const headers = raw.slice(0, raw.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ");
  const header = (name: string) => headers.match(new RegExp(`^${name}: (.*)$`, "im"))?.[1] ?? null;
  return { smtp, imap, mail, raw, header, row: draftRow(kit.db, id) };
}

const ORIGINAL = {
  messageId: "<domanda@cliente.example>",
  references: ["<radice@cliente.example>"],
  to: [person("", "info@example.com"), person("Anna", "anna@cliente.example")],
  cc: [person("Luca", "luca@studio.example")],
};

describe("the MIME message", () => {
  it("threads a reply and quotes the original", async () => {
    const kit = setup();
    const original = kit.message(ORIGINAL);
    const { mail, header } = await send(kit, compose(kit, "risposta", {}, original).id);
    expect(header("In-Reply-To")).toBe("<domanda@cliente.example>");
    expect(header("References")).toBe("<radice@cliente.example> <domanda@cliente.example>");
    expect(header("Subject")).toBe("Re: Preventivo sito");
    expect(header("From")).toContain("<info@example.com>");
    expect(header("To")).toBe("Mario Rossi <mario@cliente.example>");
    expect(header("Message-ID")).toBe(mail.messageId);
    expect(mail.messageId).toMatch(/^<[0-9a-f-]+@example\.com>$/);
    expect(mail.envelope).toEqual({ from: "info@example.com", to: ["mario@cliente.example"] });
    expect(mail.summary.text).toContain("ecco la risposta.");
    expect(mail.summary.text).toContain("Il team inKarma");
    expect(mail.summary.text).toContain("> Buongiorno, vorrei un preventivo.");
    expect(mail.summary.html).toBeTruthy();
  });

  it("reply-all keeps the others and drops our address; Bcc is only in the envelope", async () => {
    const kit = setup();
    const original = kit.message(ORIGINAL);
    const draft = compose(kit, "risposta_tutti", { bcc: [person("", "archivio@studio.example")] }, original);
    const { mail, header } = await send(kit, draft.id);
    expect(header("To")).toBe("Mario Rossi <mario@cliente.example>, Anna <anna@cliente.example>");
    expect(header("Cc")).toBe("Luca <luca@studio.example>");
    expect(header("Bcc")).toBeNull();
    expect(mail.envelope.to).toEqual([
      "mario@cliente.example",
      "anna@cliente.example",
      "luca@studio.example",
      "archivio@studio.example",
    ]);
    expect(mail.envelope.to).not.toContain("info@example.com");
  });

  it("forwards without threading headers, with the original's attachment from IMAP", async () => {
    const kit = setup();
    const original = kit.message({
      ...ORIGINAL,
      attachments: [{ partId: "2", filename: "contratto.pdf", mime: "application/pdf", size: 9, inline: false }],
    });
    const draft = compose(kit, "inoltro", { to: [person("", "socio@studio.example")] }, original);
    const { mail, header, raw, imap, row } = await send(kit, draft.id);
    expect(header("Subject")).toBe("I: Preventivo sito");
    expect(header("In-Reply-To")).toBeNull();
    expect(header("References")).toBeNull();
    expect(mail.summary.attachments).toEqual([{ filename: "contratto.pdf", size: 9 }]);
    expect(raw).toContain(Buffer.from("contenuto").toString("base64"));
    expect(imap.calls).toContainEqual(["downloadPart", "INBOX", 1, "2"]);
    expect(imap.calls.some((c) => c[0] === "addFlags")).toBe(false);
    expect(row.status).toBe("inviata");
    expect(kit.db.select().from(mailMessage).where(eq(mailMessage.id, original)).get()?.answered).toBe(false);
  });

  it("keeps the root and the last ids of a long thread", () => {
    const references = Array.from({ length: 30 }, (_, i) => `<r${i}@x.example>`);
    const headers = replyHeaders({ messageId: "<last@x.example>", references });
    expect(headers.references).toHaveLength(20);
    expect(headers.references[0]).toBe("<r0@x.example>");
    expect(headers.references.at(-1)).toBe("<last@x.example>");
  });

  it("cannot be injected into through the subject", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    kit.db.update(mailDraft).set({ subject: "Ciao\r\nBcc: spia@evil.example" }).where(eq(mailDraft.id, draft.id)).run();
    const { header, mail } = await send(kit, draft.id);
    expect(header("Bcc")).toBeNull();
    expect(mail.envelope.to).toEqual(["a@cliente.example"]);
  });
});

describe("after the send", () => {
  it("copies the same bytes to Sent and marks the original answered", async () => {
    const kit = setup();
    const original = kit.message(ORIGINAL);
    const { imap, raw, row } = await send(kit, compose(kit, "risposta", {}, original).id);
    expect(imap.calls).toContainEqual(["append", "Sent", raw, ["\\Seen"]]);
    expect(imap.calls).toContainEqual(["addFlags", "INBOX", [1], ["\\Answered"]]);
    expect(kit.db.select().from(mailMessage).where(eq(mailMessage.id, original)).get()?.answered).toBe(true);
    expect(row).toMatchObject({ status: "inviata", error: null, sentAt: later(20_000) });
  });

  it("stays sent, with a warning, when the copy cannot be saved", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    const { row } = await send(kit, draft.id, { openImap: stubImap({ appendFails: true }).openImap });
    expect(row).toMatchObject({ status: "inviata", error: APPEND_FAILED });
    expect(getDraft(kit.db, operator, draft.id)).toMatchObject({ warning: APPEND_FAILED, error: null });
  });

  it("says when the mailbox has no Sent folder", async () => {
    const kit = setup();
    kit.db.delete(mailFolder).where(eq(mailFolder.id, kit.folders[`${kit.info}:sent`])).run();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    expect((await send(kit, draft.id)).row).toMatchObject({ status: "inviata", error: NO_SENT_FOLDER });
  });

  it("reports the recipients the server refused", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example"), person("", "b@cliente.example")] });
    const { row } = await send(kit, draft.id, {
      smtp: { send: async (_a, m) => ({ messageId: m.messageId, accepted: ["a@cliente.example"], rejected: ["b@cliente.example"] }) },
    });
    expect(row).toMatchObject({ status: "inviata", error: "Non consegnata a: b@cliente.example" });
  });
});

describe("SMTP failures", () => {
  it.each([
    [{ code: "EAUTH" }, "rifiutato la password"],
    [{ code: "ECONNECTION" }, "non raggiungibile"],
    [{ code: "ESOCKET", message: "self-signed certificate" }, "Certificato"],
    [{ code: "ETLS" }, "connessione cifrata"],
    [{ code: "ETIMEDOUT", command: "DATA" }, "interrotta durante l'invio"],
    [{ code: "EENVELOPE", responseCode: 550 }, "destinatario o il mittente (codice 550)"],
    [{ responseCode: 552 }, "troppo grande"],
    [{ code: "EMESSAGE", responseCode: 554 }, "rifiutato l'invio (codice 554)"],
  ])("turns %o into a sentence", (error, sentence) => {
    expect(smtpErrorMessage(error)).toContain(sentence);
  });

  it("keeps the server's own words off the draft", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    const secret = "535 5.7.8 login info@example.com on smtp.example.com refused";
    const port = nodemailerSmtp(() => ({
      sendMail: async () => {
        throw Object.assign(new Error(secret), { code: "EAUTH" });
      },
      verify: async () => true,
      close: () => {},
    }));
    const { row, imap } = await send(kit, draft.id, { smtp: port });
    expect(row).toMatchObject({ status: "errore", error: "Il server SMTP ha rifiutato la password della casella" });
    expect(imap.calls).toEqual([]);
  });

  it("requires TLS or STARTTLS", () => {
    const account = { smtpHost: "smtp.example.com", smtpPort: 587, username: "u", password: "p" };
    const options = (smtpSecurity: "tls" | "starttls") => smtpOptionsFor({ ...account, smtpSecurity } as never);
    expect(options("starttls")).toMatchObject({ secure: false, requireTLS: true });
    expect(options("tls")).toMatchObject({ secure: true });
  });

  it("does not send from a disabled mailbox", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    approveDraft(kit.db, operator, draft.id, draft.version, { now: NOW });
    kit.db.update(mailAccount).set({ enabled: false }).where(eq(mailAccount.id, kit.info)).run();
    const smtp = fakeSmtp();
    await runSendTick(kit.db, { now: () => later(20_000), smtp: smtp.port, secretsKey, env: {} });
    expect(smtp.sent).toEqual([]);
    expect(draftRow(kit.db, draft.id)).toMatchObject({ status: "errore", error: expect.stringContaining("disattivata") });
  });

  it("does nothing with MAIL_SYNC=off", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    const { smtp, row } = await send(kit, draft.id, { env: { MAIL_SYNC: "off" } });
    expect(smtp.sent).toEqual([]);
    expect(row.status).toBe("programmata");
  });
});

describe("interrupted sends", () => {
  it("are left to a person and never repeated", async () => {
    const kit = setup();
    const draft = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    approveDraft(kit.db, operator, draft.id, draft.version, { now: NOW });
    kit.db.update(mailDraft).set({ status: "in_invio", updatedAt: NOW }).where(eq(mailDraft.id, draft.id)).run();
    expect(failInterruptedSends(kit.db, later(9 * 60_000))).toBe(0);
    const smtp = fakeSmtp();
    await runSendTick(kit.db, { now: () => later(11 * 60_000), smtp: smtp.port, secretsKey, env: {} });
    await runSendTick(kit.db, { now: () => later(DAY), smtp: smtp.port, secretsKey, env: {} });
    expect(smtp.sent).toEqual([]);
    expect(draftRow(kit.db, draft.id)).toMatchObject({ status: "errore", error: INTERRUPTED });
  });
});

describe("outbox transport", () => {
  it("writes one readable JSON file per message, uploads included, then removes the files", async () => {
    const kit = setup();
    const original = kit.message(ORIGINAL);
    const draft = compose(kit, "risposta", { bcc: [person("", "archivio@studio.example")] }, original);
    await saveUpload(kit.db, operator, draft.id, { name: "listino.txt", data: Buffer.from("prezzi") }, { now: NOW });
    expect(existsSync(draftUploadsDir(draft.id))).toBe(true);
    const outbox = path.join(dataDir(), "outbox-test");
    const { raw } = await send(kit, draft.id, { smtp: outboxSmtp(outbox) });
    expect(raw).toBe("");
    const files = readdirSync(outbox);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d+-[0-9a-f]{8}\.json$/);
    const record = JSON.parse(readFileSync(path.join(outbox, files[0]), "utf8"));
    expect(record).toMatchObject({
      to: expect.stringContaining("mario@cliente.example"),
      bcc: "archivio@studio.example",
      subject: "Re: Preventivo sito",
      inReplyTo: "<domanda@cliente.example>",
      references: ["<radice@cliente.example>", "<domanda@cliente.example>"],
      attachments: [{ filename: "listino.txt", size: 6 }],
      accountId: kit.info,
      messageId: draftRow(kit.db, draft.id).sentMessageId,
    });
    expect(JSON.stringify(record)).not.toContain("segreta-per-i-test");
    expect(existsSync(draftUploadsDir(draft.id))).toBe(false);
  });

  it("is chosen by MAIL_TRANSPORT=outbox", async () => {
    const result = await getSmtpPort({ MAIL_TRANSPORT: "outbox" }).send(
      { id: "x" } as never,
      {
        raw: Buffer.from(""),
        envelope: { from: "info@example.com", to: ["a@cliente.example"] },
        messageId: "<1@example.com>",
        summary: { from: "info@example.com", to: "a@cliente.example", subject: "s", text: "t", attachments: [] },
      },
    );
    expect(result.accepted).toEqual(["a@cliente.example"]);
  });
});

describe("cleanup", () => {
  it("deletes drafts finished more than a week ago and orphaned folders", async () => {
    const kit = setup();
    const sent = compose(kit, "nuova", { to: [person("", "a@cliente.example")] });
    await send(kit, sent.id);
    const binned = compose(kit, "nuova");
    await discardDraft(kit.db, operator, binned.id, { now: NOW });
    const open = compose(kit, "nuova");
    await saveUpload(kit.db, operator, open.id, { name: "a.txt", data: Buffer.from("a") });
    const orphan = compose(kit, "nuova");
    await saveUpload(kit.db, operator, orphan.id, { name: "a.txt", data: Buffer.from("a") });
    kit.db.delete(mailDraft).where(eq(mailDraft.id, orphan.id)).run();
    const old = new Date(NOW.getTime() - 2 * DAY); // the test clock, not the real one
    utimesSync(draftUploadsDir(orphan.id), old, old);

    expect(await purgeOldDrafts(kit.db, later(6 * DAY))).toBe(0);
    expect(await purgeOldDrafts(kit.db, later(8 * DAY))).toBe(2);
    expect(kit.db.select({ id: mailDraft.id }).from(mailDraft).all()).toEqual([{ id: open.id }]);
    expect(existsSync(draftUploadsDir(orphan.id))).toBe(false);
  });

  it("deletes new emails left completely empty for a day, and nothing that has content", async () => {
    const kit = setup();
    const empty = compose(kit, "nuova", { body: "" });
    const titled = compose(kit, "nuova", { body: "", subject: "Da finire" });
    expect(await purgeOldDrafts(kit.db, later(DAY / 2))).toBe(0);
    expect(await purgeOldDrafts(kit.db, later(2 * DAY))).toBe(1);
    const left = kit.db.select({ id: mailDraft.id }).from(mailDraft).all().map((r) => r.id);
    expect(left).toContain(titled.id);
    expect(left).not.toContain(empty.id);
  });
});
