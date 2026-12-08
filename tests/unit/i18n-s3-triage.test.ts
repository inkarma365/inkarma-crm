import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { mailAccount, mailMessage, user } from "@/db/schema";
import { rowSummary, triageTexts } from "@/components/mail/client/ai-text";
import { triageMessage, triageRequestFor } from "@/server/ai/triage";
import { listMessages } from "@/server/mail/queries";
import { aiDeps, spyLlm } from "./ai-kit";
import { admin, later, NOW, setup } from "./mail-drafts-kit";

it("requests and stores Croatian triage for an authorized operator and shows it in the list", async () => {
  const { db, info, message } = setup();
  const id = message({ triageStatus: "da_fare", receivedAt: later(-60_000) });
  const account = db.select().from(mailAccount).where(eq(mailAccount.id, info)).get()!;
  const row = () => db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!;
  const schema = () => triageRequestFor(db, account, row(), "fake", NOW).response_format!.json_schema.schema;
  expect(schema().properties).not.toHaveProperty("summaryHr");
  db.update(user).set({ locale: "hr" }).where(eq(user.id, "op")).run();
  expect(schema().properties).toHaveProperty("summaryHr");
  const { llm } = spyLlm();
  expect(await triageMessage(db, id, aiDeps(llm).deps)).toBe("fatto");
  expect(row().triage?.i18n?.hr?.summary).toBe("Probni sažetak");
  expect(triageTexts(row().triage, "hr").summary).toBe("Probni sažetak");
  const item = listMessages(db, admin).items.find((m) => m.id === id)!;
  expect(rowSummary(item, "hr")).toBe("Probni sažetak");
  expect(rowSummary(item, "it")).toBe(row().summary);
});

it("shows the Croatian heuristic reason while retaining the Italian diagnostic", async () => {
  const { db, info, message } = setup();
  const id = message({ triageStatus: "da_fare", spamScore: 18, receivedAt: later(-60_000) });
  const { llm } = spyLlm();
  expect(await triageMessage(db, id, aiDeps(llm).deps)).toBe("fatto");
  const triage = db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!.triage!;
  expect(triage.reason).toBe("Punteggio antispam 18");
  expect(triageTexts(triage, "hr").reason).toBe("Antispam rezultat 18");
  expect(listMessages(db, admin, { accountId: info }).items.length).toBeGreaterThan(0);
});
