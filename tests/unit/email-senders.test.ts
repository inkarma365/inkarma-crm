import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { user } from "@/db/schema";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { NO_EMAIL, RECEIPT_SEND_FAILED, sendReceiptEmail } from "@/server/receipt-email";
import { changeStatus } from "@/server/status";
import { projectInput } from "../helpers/project";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

let dataDir = "";
beforeAll(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-email-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function setup(email: string | null = "mario@example.com") {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const customer = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", ...(email ? { email } : {}) });
  const { job: j } = createJob(db, intakeInput.parse(projectInput(customer.id)), "u1", testDeps().deps);
  return { db, job: j };
}

describe("project sheet email", () => {
  it("sends html + text with the sheet attached and the «Segui il progetto» button", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps({ baseUrl: "https://crm.example.it" });
    await expect(sendReceiptEmail(db, { jobId: j.id, byUserId: "u1" }, deps)).resolves.toEqual({ email: "mario@example.com" });
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.to).toBe("mario@example.com");
    expect(m.subject).toBe(`Scheda progetto — Sito vetrina (${j.code})`);
    expect(m.attachments?.map((a) => a.filename)).toEqual([`${j.code}-scheda-progetto.pdf`]);
    expect(m.html).toContain(`href="https://crm.example.it/s/${j.publicToken}"`);
    expect(m.html).toContain("Segui il progetto");
    expect(m.text).toContain(`Segui il progetto: https://crm.example.it/s/${j.publicToken}`);
    expect(m.text).toContain("Gentile Mario Rossi");
    expect(m.text).toContain("Il team di inKarma");
  });

  it("without a customer email nothing is sent; a failing mailer is reported and not noted", async () => {
    const none = setup(null);
    await expect(sendReceiptEmail(none.db, { jobId: none.job.id, byUserId: "u1" }, testDeps().deps)).rejects.toThrow(NO_EMAIL);
    const { db, job: j } = setup();
    const { deps } = testDeps({ mailer: { send: async () => { throw new Error("boom"); } } });
    await expect(sendReceiptEmail(db, { jobId: j.id, byUserId: "u1" }, deps)).rejects.toThrow(RECEIPT_SEND_FAILED);
  });
});

describe("status email layout", () => {
  it("sends the proposal button for proposta_inviata and the follow button elsewhere, html and text each time", async () => {
    const { db, job: j } = setup();
    const { deps, sent } = testDeps({ baseUrl: "https://crm.example.it" });
    await changeStatus(db, { jobId: j.id, to: "proposta_inviata", byUserId: "u1", sendEmail: true }, deps);
    await changeStatus(db, { jobId: j.id, to: "in_sviluppo", byUserId: "u1", sendEmail: true }, deps);
    const link = `https://crm.example.it/s/${j.publicToken}`;
    expect(sent).toHaveLength(2);
    expect(sent[0].html).toContain("Vedi e approva la proposta");
    expect(sent[1].html).toContain(">Segui il progetto</a>");
    for (const m of sent) {
      expect(m.html).toContain(`href="${link}"`);
      expect(m.text).toContain(link);
      expect(m.text).toContain("Il team di inKarma");
    }
  });
});
