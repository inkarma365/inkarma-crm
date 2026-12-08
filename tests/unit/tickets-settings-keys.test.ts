import { describe, expect, it } from "vitest";
import { setting } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { getSettings, updateSettings } from "@/server/settings";

describe("settings and the ticket worker rows (G3 M8)", () => {
  it("getSettings ignores ticket_reply:* and ticket_autodraft:* rows and updateSettings leaves them alone", () => {
    const db = createTestDb();
    const before = getSettings(db);
    db.insert(setting).values({ key: "ticket_reply:abc", value: { status: "in_invio", staleStuff: true } }).run();
    db.insert(setting).values({ key: "ticket_autodraft:abc", value: { attempts: 1, retryAt: 1 } }).run();
    expect(getSettings(db)).toEqual(before);
    expect(Object.keys(getSettings(db))).not.toContain("ticket_reply:abc");
    updateSettings(db, { staleDays: 3 });
    expect(getSettings(db)).toEqual({ ...before, staleDays: 3 });
    const keys = db.select().from(setting).all().map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(["ticket_reply:abc", "ticket_autodraft:abc"]));
    expect(db.select().from(setting).all().find((r) => r.key === "ticket_reply:abc")?.value).toEqual({ status: "in_invio", staleStuff: true });
  });
});
