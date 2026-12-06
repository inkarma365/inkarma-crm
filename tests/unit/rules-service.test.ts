import { describe, expect, it } from "vitest";
import { user } from "@/db/schema";
import { listRules, saveRules, RULE_NO_USERS } from "@/server/rules";
import { createJob } from "@/server/jobs";
import { projectInput } from "../helpers/project";
import { createCustomer } from "@/server/customers";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

function seed() {
  const db = createTestDb();
  for (const id of ["u1", "u2", "u3"]) {
    db.insert(user).values({ id, name: id.toUpperCase(), email: `${id}@x.it`, role: "user", banned: id === "u3" }).run();
  }
  return db;
}

describe("rules service", () => {
  it("replaces all rules, ordering positions per workspace", () => {
    const db = seed();
    saveRules(db, [{ workspace: "web", projectType: "landing", urgency: null, userIds: ["u1"], enabled: true }]);
    const saved = saveRules(db, [
      { workspace: "mkt", projectType: null, urgency: "emergenza", userIds: ["u2"], enabled: true },
      { workspace: "web", projectType: "ecommerce", urgency: null, userIds: ["u2", "u1", "u2"], enabled: true },
      { workspace: "web", projectType: null, urgency: "priorita", userIds: ["u1"], enabled: false },
    ]);
    expect(saved.map((r) => [r.workspace, r.projectType, r.position])).toEqual([
      ["mkt", null, 0],
      ["web", "ecommerce", 0],
      ["web", null, 1],
    ]);
    expect(saved[1].userIds).toEqual(["u2", "u1"]);
    expect(saved.every((r) => !("category" in r) && !("deviceType" in r))).toBe(true);
    expect(listRules(db)).toEqual(saved);
  });

  it("rejects a project type of another workspace, no users, unknown users", () => {
    const db = seed();
    saveRules(db, [{ workspace: "web", projectType: "landing", urgency: null, userIds: ["u1"], enabled: true }]);
    expect(() => saveRules(db, [{ workspace: "mkt", projectType: "ecommerce", urgency: null, userIds: ["u1"], enabled: true }])).toThrow(
      "Tipo di progetto non valido",
    );
    expect(() => saveRules(db, [{ workspace: "web", projectType: null, urgency: null, userIds: [], enabled: true }])).toThrow(RULE_NO_USERS);
    expect(() => saveRules(db, [{ workspace: "web", projectType: null, urgency: null, userIds: ["ghost"], enabled: true }])).toThrow(
      "Utente non trovato",
    );
    // nothing was replaced
    expect(listRules(db)).toHaveLength(1);
  });

  it("saved rules drive the assignment of a new job (e-commerce → u2 only)", () => {
    const db = seed();
    saveRules(db, [{ workspace: "web", projectType: "ecommerce", urgency: null, userIds: ["u2"], enabled: true }]);
    const c = createCustomer(db, { name: "Mario Rossi", phone: "3471234567" });
    const { deps } = testDeps();
    const shop = createJob(db, projectInput(c.id, { projectType: "ecommerce", title: "Shop" }), "u1", deps);
    expect(shop.assigneeIds).toEqual(["u2"]);
    const landing = createJob(db, projectInput(c.id, { projectType: "landing", title: "Landing" }), "u1", deps);
    // no rule matches → every active user (u3 is deactivated)
    expect(landing.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
});
