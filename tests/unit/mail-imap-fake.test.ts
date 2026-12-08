/** The fake server and the sample mailboxes the end-to-end tests run on. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { mailAccount, mailMessage } from "@/db/schema";
import type { AccountCredentials } from "@/server/mail/accounts";
import { getMessageBody } from "@/server/mail/body";
import { fakeImapServer, FakeImapServer, openFakeImap, resetFakeImap, type FakeFixture } from "@/server/mail/imap/fake";
import { imapflowOptions, summarizeStructure, toImapError } from "@/server/mail/imap/imapflow";
import { ImapError } from "@/server/mail/imap/types";
import { getRawHeaders, openAttachment } from "@/server/mail/attachments";
import { getThread, listMessages } from "@/server/mail/queries";
import { admin, bySubject, stored, sync, world } from "./mail-sync-kit";

const DIR = path.join(process.cwd(), "tests/fixtures/mail");
const fixture = (email: string) => JSON.parse(readFileSync(path.join(DIR, `${email}.json`), "utf8")) as FakeFixture;
const credentials = (extra: Partial<AccountCredentials> = {}) =>
  ({
    email: "info@example.com",
    username: "info@example.com",
    password: "segreta",
    imapHost: "imap.example.com",
    imapPort: 993,
    imapSecurity: "tls",
    ...extra,
  }) as AccountCredentials;

const read = async (stream: AsyncIterable<unknown>) => {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c as Buffer));
  return Buffer.concat(chunks);
};

afterEach(() => resetFakeImap());

describe("fake IMAP server", () => {
  it("loads the sample mailbox of an address and fails on request", async () => {
    const port = await openFakeImap(credentials());
    expect((await port.listFolders()).map((f) => f.specialUse)).toEqual(["inbox", "sent", "drafts", "junk", "trash"]);
    expect((await port.status("INBOX")).total).toBeGreaterThan(5);
    await expect(openFakeImap(credentials({ password: "password-errata" }))).rejects.toMatchObject({ kind: "auth" });
    await expect(openFakeImap(credentials({ imapHost: "irraggiungibile.example.com" }))).rejects.toMatchObject({ kind: "unreachable" });
  });

  it("keeps what is appended (the sent mail of the CRM) readable", async () => {
    const server = fakeImapServer("nuova@example.com");
    const port = server.open();
    const raw = [
      "From: Agenzia <nuova@example.com>",
      "To: cliente@cliente.example",
      "Subject: =?utf-8?B?UmlzcG9zdGEgcXVhbGl0w6A=?=",
      "Message-ID: <inviata@example.com>",
      "In-Reply-To: <domanda@cliente.example>",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Buongiorno",
    ].join("\r\n");
    const { uid } = await port.append("Sent", Buffer.from(raw), ["\\Seen"]);
    const [message] = await port.fetchHeaders("Sent", { uids: [uid!] });
    expect(message.envelope).toMatchObject({
      subject: "Risposta qualità",
      messageId: "<inviata@example.com>",
      inReplyTo: "<domanda@cliente.example>",
    });
    expect(message.flags).toEqual(["\\Seen"]);
  });

  it("wakes IDLE on new mail and rejects it when the connection drops", async () => {
    const server = new FakeImapServer();
    const port = server.open();
    const controller = new AbortController();
    let arrivals = 0;
    const listening = port.idle("INBOX", { onExists: () => arrivals++ }, controller.signal);
    await new Promise((r) => setTimeout(r, 0));
    server.deliver({ from: "a@b.example", subject: "x" });
    await new Promise((r) => setTimeout(r, 0));
    expect(arrivals).toBe(1);
    controller.abort();
    await listening;
    const again = port.idle("INBOX", {}, new AbortController().signal);
    const dropped = expect(again).rejects.toBeInstanceOf(ImapError);
    await new Promise((r) => setTimeout(r, 0));
    server.drop();
    await dropped;
  });
});

describe("sample mailboxes", () => {
  const emails = readdirSync(DIR).map((f) => f.replace(/\.json$/, ""));

  it("are three, made only of example addresses", () => {
    expect(emails.sort()).toEqual(["amministrazione@example.com", "info@example.com", "supporto@example.com"]);
    for (const email of emails) {
      const text = readFileSync(path.join(DIR, `${email}.json`), "utf8");
      for (const [address] of text.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) expect(address).toMatch(/(@example\.com|\.example)$/);
    }
  });

  it("synchronize into the unified inbox the e2e story needs", async () => {
    const w = await world();
    const accounts = emails.map((email) => w.addAccount(email, fixture(email)));
    for (const a of accounts) expect((await sync(w, a.id)).status).toBe("ok");
    const id = (email: string) => w.db.select().from(mailAccount).where(eq(mailAccount.email, email)).get()!.id;
    const info = id("info@example.com");
    expect(listMessages(w.db, admin, {}, w.clock.now).items.length).toBeGreaterThanOrEqual(10);
    expect(listMessages(w.db, admin, { view: "attesa" }, w.clock.now).items.map((i) => i.subject)).toContain("Proposta per il restyling del logo");

    // the quote conversation, with its attachment
    const quote = stored(w.db, info).find((m) => m.hasAttachments && m.folder === "inbox")!;
    const thread = await getThread(w.db, admin, quote.id, w.deps);
    expect(thread.messages.map((m) => m.folderUse)).toEqual(["inbox", "sent", "inbox"]);
    const file = await openAttachment(w.db, admin, quote.id, quote.attachments[0].partId, w.deps);
    expect(file.filename).toBe("elenco-pagine.xlsx");
    expect((await read(file.stream)).subarray(0, 2).toString()).toBe("PK");
    expect(await getRawHeaders(w.db, admin, quote.id, w.deps)).toContain("Subject:");

    // one-click and mailto unsubscribe, spam and phishing signals
    expect(bySubject(w.db, info, "Le novità di dicembre: backup immutabili")).toMatchObject({ isBulk: true, listUnsubscribePost: true });
    expect(bySubject(w.db, id("amministrazione@example.com"), "Sconto 30% sulle risme di carta").listUnsubscribe).toMatch(/^<mailto:/);
    expect(bySubject(w.db, info, "HAI VINTO! Ritira subito il tuo buono da 500 euro").spamScore).toBeGreaterThanOrEqual(15);
    expect(bySubject(w.db, info, "La tua casella sarà disattivata oggi").auth).toMatchObject({ dkim: "fail", dmarc: "fail" });

    // the newsletter: remote images hidden, tracking pixel and script gone
    const news = bySubject(w.db, info, "Le novità di dicembre: backup immutabili");
    const hidden = await getMessageBody(w.db, admin, news.id, {}, w.deps);
    expect(hidden.blockedImages).toBeGreaterThan(0);
    expect(hidden.html).not.toMatch(/<script|track\.cloudnotizie|cdn\.cloudnotizie/);
    const shown = await getMessageBody(w.db, admin, news.id, { images: true }, w.deps);
    expect(shown.html).toContain("https://cdn.cloudnotizie.example/testata.png");
    // once it is phishing nothing remote loads, even when asked (print, a typed URL)
    const triage = { category: "newsletter", priority: "bassa", needsReply: false, isSpam: false, isPhishing: true, confidence: 0.9, summary: "", keyPoints: [] };
    w.db.update(mailMessage).set({ triage: triage as never }).where(eq(mailMessage.id, news.id)).run();
    const refused = await getMessageBody(w.db, admin, news.id, { images: true }, w.deps);
    expect(refused).toMatchObject({ images: false });
    expect(refused.html).not.toContain("https://cdn.cloudnotizie.example/testata.png");

    // an inline image goes through the attachments route
    const broken = bySubject(w.db, id("supporto@example.com"), "Il modulo contatti dà errore");
    expect(broken.hasAttachments).toBe(false);
    expect((await getMessageBody(w.db, admin, broken.id, {}, w.deps)).html).toContain(`/api/posta/allegati/${broken.id}/`);
  });
});

describe("imapflow adapter helpers", () => {
  it("never logs and always uses TLS as configured", () => {
    expect(imapflowOptions(credentials())).toMatchObject({ secure: true, logger: false });
    expect(imapflowOptions(credentials({ imapSecurity: "starttls", imapPort: 143 }))).toMatchObject({ secure: false, doSTARTTLS: true });
  });

  it("turns library errors into Italian ones without their text", () => {
    const auth = toImapError(Object.assign(new Error("NO [AUTHENTICATIONFAILED] secret"), { authenticationFailed: true }));
    expect(auth).toMatchObject({ kind: "auth", message: "Password rifiutata dal server" });
    expect(toImapError(Object.assign(new Error("x"), { code: "ENOTFOUND" })).kind).toBe("unreachable");
  });

  it("reads text, HTML and attachments out of a body structure", () => {
    const summary = summarizeStructure({
      type: "multipart/mixed",
      childNodes: [
        {
          part: "1",
          type: "multipart/alternative",
          childNodes: [
            { part: "1.1", type: "text/plain", size: 10 },
            { part: "1.2", type: "text/html", size: 20 },
          ],
        },
        { part: "2", type: "application/pdf", size: 30, disposition: "attachment", dispositionParameters: { filename: "a.pdf" } },
      ],
    });
    expect(summary).toMatchObject({ text: { partId: "1.1" }, html: { partId: "1.2" }, attachments: [{ partId: "2", filename: "a.pdf" }] });
  });
});
