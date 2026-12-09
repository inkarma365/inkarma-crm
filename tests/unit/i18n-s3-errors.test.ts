import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { mailMessage, user } from "@/db/schema";
import { skillNameSchema } from "@/domain/mail/validation";
import { validationRef } from "@/i18n/messages/mailsrv-validation";
import { renderRef } from "@/i18n/ref";
import { localizeZodIssue } from "@/i18n/zod";
import { generateDraft, type DraftEvent } from "@/server/ai/draft-generate";
import { previewSkillImport } from "@/server/ai/skill-import";
import { triageMessage } from "@/server/ai/triage";
import { userMessage } from "@/server/errors";
import { trash } from "@/server/mail/actions";
import { aiDeps, spyLlm } from "./ai-kit";
import { admin, later, setup } from "./mail-drafts-kit";

it("translates validation messages, also the ones rethrown from a skill import", () => {
  const issue = skillNameSchema.safeParse("Nome Sbagliato").error!.issues[0];
  expect(localizeZodIssue(issue, "hr")).toMatch(/^Nevaljan naziv/);
  expect(renderRef(validationRef("Massimo 64 caratteri")!, "hr")).toBe("Najviše 64 znakova");
  let thrown: unknown;
  try {
    previewSkillImport(new TextEncoder().encode("senza intestazione"));
  } catch (e) {
    thrown = e;
  }
  expect(userMessage(thrown, "test", "hr")).toMatch(/^SKILL\.md mora/);
});

it("sends draft steps and errors in the requested language", async () => {
  const { db } = setup();
  const events: DraftEvent[] = [];
  const { llm } = spyLlm();
  await generateDraft(db, admin, { messageId: "missing", kind: "risposta" }, aiDeps(llm).deps, (e) => events.push(e), {
    locale: "hr",
  });
  expect(events).toEqual([{ type: "error", message: "Poruka nije pronađena" }]);
});

it("reports batch failures in the language of the user", async () => {
  const { db } = setup();
  expect((await trash(db, admin, ["missing"])).failed).toEqual([{ id: "missing", error: "Messaggio non trovato" }]);
  db.update(user).set({ locale: "hr" }).where(eq(user.id, admin.id)).run();
  expect((await trash(db, admin, ["missing"])).failed).toEqual([{ id: "missing", error: "Poruka nije pronađena" }]);
});

it("adds Croatian texts to a certain case and keeps the Italian summary", async () => {
  const { db, message } = setup();
  db.update(user).set({ locale: "hr" }).where(eq(user.id, "op")).run();
  const id = message({ triageStatus: "da_fare", spamScore: 18, receivedAt: later(-60_000) });
  const { llm } = spyLlm();
  expect(await triageMessage(db, id, aiDeps(llm).deps)).toBe("fatto");
  const row = db.select().from(mailMessage).where(eq(mailMessage.id, id)).get()!;
  expect(row.summary).toBe("Il server di posta lo segna come spam");
  expect(row.triage?.i18n?.hr).toEqual({
    summary: "Poslužitelj pošte označio je poruku kao neželjenu",
    keyPoints: [],
    reason: "Antispam rezultat 18",
  });
});
