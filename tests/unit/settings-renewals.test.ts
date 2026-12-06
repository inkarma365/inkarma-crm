import { describe, expect, it } from "vitest";
import { user } from "@/db/schema";
import type { RenewalSettings } from "@/domain/defaults";
import { getSettings, updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

describe("renewals and monitoring settings", () => {
  const invalid: Partial<RenewalSettings>[] = [
    { leadDays: [] }, { leadDays: [1, 7, 30, 120] }, { leadDays: [7, 7] },
    { leadDays: [0] }, { leadDays: [121] }, { leadDays: [1.5] },
    { shortPeriodLeadDays: 0 }, { shortPeriodLeadDays: 31 },
    { sendHour: -1 }, { sendHour: 24 },
  ];
  it.each(invalid.map((value) => [value]))("rejects renewals %j", (renewals) => {
    const db = createTestDb();
    expect(() => updateSettings(db, { renewals })).toThrow();
  });

  it.each([0, 13, 1.5])("rejects %s failed checks", (downAfterFailures) => {
    expect(() => updateSettings(createTestDb(), { monitoring: { downAfterFailures } })).toThrow();
  });

  it("validates the available placeholders", () => {
    const db = createTestDb();
    expect(() => updateSettings(db, { renewals: { subject: "{{codice}}" } })).toThrow("Variabile sconosciuta");
    expect(() => updateSettings(db, { renewals: { body: "{{ sconosciuto }}" } })).toThrow("Variabile sconosciuta");
    expect(updateSettings(db, { renewals: { subject: "{{cliente}} {{azienda}} {{scadenza}}", body: "{{giorni}} {{elenco}} {{totale}}" } })
      .renewals.body).toBe("{{giorni}} {{elenco}} {{totale}}");
  });

  it("accepts existing users only, leaves other settings intact on error, and replaces arrays", () => {
    const db = createTestDb();
    db.insert(user).values({ id: "known", name: "Operatore", email: "operatore@example.com" }).run();
    const patch = { monitoring: { alertUserIds: ["known"], downAfterFailures: 12 }, renewals: { leadDays: [120, 7], sendHour: 0 } };
    expect(updateSettings(db, patch)).toMatchObject(patch);
    expect(() => updateSettings(db, { renewals: { leadDays: [10] }, monitoring: { alertUserIds: ["missing"] } }))
      .toThrow("Uno dei destinatari degli avvisi non esiste");
    expect(getSettings(db)).toMatchObject(patch);
    expect(updateSettings(db, { monitoring: { alertUserIds: [] }, renewals: { leadDays: [1] } }))
      .toMatchObject({ monitoring: { alertUserIds: [], downAfterFailures: 12 }, renewals: { leadDays: [1], sendHour: 0 } });
  });
});
