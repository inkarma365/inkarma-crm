import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { removeBrandLogo, saveBrandLogo } from "@/server/brand-logo";
import { brandFromSettings, brandWithLogo } from "@/server/email/brand";
import { previewEmail, sendTestEmail } from "@/server/email/test-send";
import { sendCustomerEmail, sendTeamEmail } from "@/server/email/send";
import { outboxMailer, smtpMailer } from "@/server/mailer";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { makePng } from "../helpers/images";

let db: ReturnType<typeof createTestDb>;
const png = makePng(300, 100);
beforeEach(() => {
  db = createTestDb();
  removeBrandLogo(db);
  sendMail.mockClear();
});

const settings = DEFAULT_SETTINGS;
const content = { body: "Buongiorno" };
const logoRow = () => saveBrandLogo(db, { bytes: png, originalName: "logo.png", byUserId: null }, testDeps().deps);

describe("brandWithLogo", () => {
  it("is the plain brand without a logo and carries the logo with one", () => {
    expect(brandWithLogo(db, settings)).toEqual(brandFromSettings(settings));
    logoRow();
    const b = brandWithLogo(db, settings);
    expect(b.logo).toMatchObject({ cid: "logo@crm", mime: "image/png", width: 300, height: 100 });
    expect(b.logo?.bytes.equals(png)).toBe(true);
  });
});

describe("sending", () => {
  it("attaches the logo inline (cid) to a customer email, before the other attachments", async () => {
    logoRow();
    const { deps, sent } = testDeps();
    await sendCustomerEmail(deps, {
      to: "a@b.it",
      meta: { kind: "prova" },
      subject: "S",
      content,
      brand: brandWithLogo(db, settings),
      attachments: [{ filename: "r.pdf", content: Buffer.from("PDF") }],
    });
    expect(sent[0].html).toContain("cid:logo@crm");
    expect(sent[0].attachments).toEqual([
      { filename: "logo.png", content: png, cid: "logo@crm", contentType: "image/png", contentDisposition: "inline" },
      { filename: "r.pdf", content: Buffer.from("PDF") },
    ]);
  });

  it("attaches it to a team email too, and nothing without a logo", async () => {
    const { deps, sent } = testDeps();
    await sendTeamEmail(deps, { to: "a@b.it",
      meta: { kind: "prova" }, subject: "S", content, brand: brandWithLogo(db, settings) });
    expect(sent[0].attachments).toBeUndefined();
    expect(sent[0].html).not.toContain("<img");
    logoRow();
    await sendTeamEmail(deps, { to: "a@b.it",
      meta: { kind: "prova" }, subject: "S", content, brand: brandWithLogo(db, settings) });
    expect(sent[1].attachments?.map((a) => a.cid)).toEqual(["logo@crm"]);
  });

  it("names a JPEG logo logo.jpg", async () => {
    const { deps, sent } = testDeps();
    const brand = brandFromSettings(settings);
    await sendTeamEmail(deps, { to: "a@b.it",
      meta: { kind: "prova" }, subject: "S", content, brand: { ...brand, logo: { cid: "logo@crm", mime: "image/jpeg", bytes: Buffer.from("j"), width: 100, height: 100 } } });
    expect(sent[0].attachments?.[0]).toMatchObject({ filename: "logo.jpg", contentType: "image/jpeg" });
  });

  it("the test send of a message attaches the logo with a cid, the preview points at the public URL", async () => {
    const logo = logoRow();
    const { deps, sent } = testDeps();
    await sendTestEmail(db, deps, { key: "brief", user: { id: "u", email: "me@b.it" } });
    expect(sent[0].html).toContain("cid:logo@crm");
    expect(sent[0].attachments?.[0].cid).toBe("logo@crm");
    const preview = previewEmail(db, "brief", "https://crm.example.it");
    expect(preview.html).toContain(`src="https://crm.example.it/brand/logo/${logo.sha256.slice(0, 16)}"`);
    expect(preview.html).not.toContain("cid:");
  });
});

describe("mailers", () => {
  it("the outbox records the cid of inline attachments", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "outbox-logo-"));
    await outboxMailer(dir).send({
      to: "a@b.it",
      meta: { kind: "prova" },
      subject: "S",
      text: "T",
      attachments: [{ filename: "logo.png", content: png, cid: "logo@crm", contentDisposition: "inline" }, { filename: "r.pdf", content: Buffer.from("PDF") }],
    });
    const rec = JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8"));
    expect(rec.attachments).toEqual([
      { filename: "logo.png", size: png.length, cid: "logo@crm" },
      { filename: "r.pdf", size: 3 },
    ]);
  });

  it("SMTP passes cid, contentType and contentDisposition on to nodemailer", async () => {
    await smtpMailer({ host: "h", port: 587, from: "x@y.it" }).send({
      to: "a@b.it",
      meta: { kind: "prova" },
      subject: "S",
      text: "T",
      attachments: [
        { filename: "logo.png", content: png, cid: "logo@crm", contentType: "image/png", contentDisposition: "inline" },
        { filename: "r.pdf", content: Buffer.from("PDF") },
      ],
    });
    const arg = sendMail.mock.calls[0] as unknown as [{ attachments: object[] }];
    expect(arg[0].attachments).toEqual([
      { filename: "logo.png", content: png, cid: "logo@crm", contentType: "image/png", contentDisposition: "inline" },
      { filename: "r.pdf", content: Buffer.from("PDF") },
    ]);
  });
});
