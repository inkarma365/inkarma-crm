import { describe, expect, it } from "vitest";
import { user } from "@/db/schema";
import { archiveCategory, createCategory } from "@/server/categories";
import { listRules, saveRules, RULE_NO_USERS, type RuleInput } from "@/server/rules";
import { createJob, intakeInput } from "@/server/jobs";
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

const rule = (o: Partial<RuleInput> = {}): RuleInput => ({ categoryId: null, serviceId: null, urgency: null, userIds: ["u1"], enabled: true, ...o });

describe("rules service", () => {
  it("replaces all rules; the position is the order of the list", () => {
    const db = seed();
    saveRules(db, [rule({ categoryId: "siti_web", serviceId: "landing" })]);
    const saved = saveRules(db, [
      rule({ categoryId: "marketing", urgency: "emergenza", userIds: ["u2"] }),
      rule({ categoryId: "siti_web", serviceId: "ecommerce", userIds: ["u2", "u1", "u2"] }),
      rule({ urgency: "priorita", enabled: false }),
    ]);
    expect(saved.map((r) => [r.categoryId, r.serviceId, r.position])).toEqual([
      ["marketing", null, 0],
      ["siti_web", "ecommerce", 1],
      [null, null, 2],
    ]);
    expect(saved[1].userIds).toEqual(["u2", "u1"]);
    expect(saved.every((r) => !("workspace" in r) && !("projectType" in r))).toBe(true);
    expect(listRules(db)).toEqual(saved);
  });

  it("rejects a service of another category, a service without category, no users, unknown users and unknown categories", () => {
    const db = seed();
    saveRules(db, [rule({ categoryId: "siti_web", serviceId: "landing" })]);
    expect(() => saveRules(db, [rule({ categoryId: "marketing", serviceId: "ecommerce" })])).toThrow("Servizio non valido per la categoria scelta");
    expect(() => saveRules(db, [rule({ serviceId: "ecommerce" })])).toThrow("Scegli la categoria del servizio");
    expect(() => saveRules(db, [rule({ categoryId: "zzz" })])).toThrow("Categoria non valida");
    expect(() => saveRules(db, [rule({ userIds: [] })])).toThrow(RULE_NO_USERS);
    expect(() => saveRules(db, [rule({ userIds: ["ghost"] })])).toThrow("Utente non trovato");
    // nothing was replaced
    expect(listRules(db)).toHaveLength(1);
  });

  it("a rule may name an archived category", () => {
    const db = seed();
    createCategory(db, { label: "Video" });
    archiveCategory(db, "video");
    expect(saveRules(db, [rule({ categoryId: "video" })])).toHaveLength(1);
  });

  it("saved rules drive the assignment of a new job (e-commerce → u2 only)", () => {
    const db = seed();
    saveRules(db, [rule({ categoryId: "siti_web", serviceId: "ecommerce", userIds: ["u2"] })]);
    const c = createCustomer(db, { name: "Mario Rossi", phone: "3471234567" });
    const { deps } = testDeps();
    const create = (o: Parameters<typeof projectInput>[1]) => createJob(db, intakeInput.parse(projectInput(c.id, o)), "u1", deps);
    const shop = create({ serviceIds: ["ecommerce"], title: "Shop" });
    expect(shop.assigneeIds).toEqual(["u2"]);
    const landing = create({ serviceIds: ["landing"], title: "Landing" });
    // no rule matches → every active user (u3 is deactivated)
    expect(landing.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });

  it("a multi-category project is routed by every matching category rule", () => {
    const db = seed();
    saveRules(db, [rule({ categoryId: "siti_web", userIds: ["u1"] }), rule({ categoryId: "marketing", userIds: ["u2"] })]);
    const c = createCustomer(db, { name: "Mario Rossi", phone: "3471234567" });
    const { deps } = testDeps();
    const both = createJob(db, intakeInput.parse(projectInput(c.id, { categoryIds: ["siti_web", "marketing"], serviceIds: [] })), "u1", deps);
    expect(both.assigneeIds.sort()).toEqual(["u1", "u2"]);
  });
});
