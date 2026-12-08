import { describe, expect, it } from "vitest";
import { matchAssignees, ruleMatches, type Rule } from "@/domain/rules";

const rule = (o: Partial<Rule>): Rule => ({
  id: "r",
  categoryId: null,
  serviceId: null,
  urgency: null,
  userIds: [],
  position: 0,
  enabled: true,
  ...o,
});
const job = { categoryIds: ["siti_web"], serviceIds: ["ecommerce"], urgency: "standard" as const };

describe("matchAssignees", () => {
  it("matches a service rule", () => {
    expect(matchAssignees([rule({ categoryId: "siti_web", serviceId: "ecommerce", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("unions matching rules without duplicates", () => {
    const rules = [
      rule({ categoryId: "siti_web", serviceId: "ecommerce", userIds: ["a", "b"] }),
      rule({ urgency: "standard", userIds: ["b", "c"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b", "c", "d"]).sort()).toEqual(["a", "b", "c"]);
  });
  it("falls back to all active users when nothing matches", () => {
    expect(matchAssignees([rule({ categoryId: "siti_web", serviceId: "landing", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("ignores disabled rules", () => {
    expect(matchAssignees([rule({ enabled: false, userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("removes deactivated users", () => {
    expect(matchAssignees([rule({ userIds: ["a", "x"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("ignores rules of another category and non-matching service/urgency", () => {
    const rules = [
      rule({ categoryId: "marketing", userIds: ["a"] }),
      rule({ serviceId: "x", userIds: ["a"] }),
      rule({ urgency: "emergenza", userIds: ["a"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("a project with several categories gets the users of each matching category rule", () => {
    const multi = { categoryIds: ["siti_web", "marketing"], serviceIds: [], urgency: "standard" as const };
    const rules = [rule({ categoryId: "siti_web", userIds: ["a"] }), rule({ categoryId: "marketing", userIds: ["b"] }), rule({ categoryId: "ai", userIds: ["c"] })];
    expect(matchAssignees(rules, multi, ["a", "b", "c", "d"]).sort()).toEqual(["a", "b"]);
  });
});

describe("ruleMatches", () => {
  it("is the per-rule test used by matchAssignees", () => {
    expect(ruleMatches(rule({ categoryId: "siti_web" }), job)).toBe(true);
    expect(ruleMatches(rule({ categoryId: "siti_web", serviceId: "ecommerce" }), job)).toBe(true);
    expect(ruleMatches(rule({ categoryId: "siti_web", serviceId: "landing" }), job)).toBe(false);
    expect(ruleMatches(rule({ enabled: false }), job)).toBe(false);
    expect(ruleMatches(rule({ categoryId: "marketing" }), job)).toBe(false);
    expect(ruleMatches(rule({ urgency: "standard" }), job)).toBe(true);
    expect(ruleMatches(rule({ urgency: "emergenza" }), job)).toBe(false);
    expect(ruleMatches(rule({}), { ...job, categoryIds: [], serviceIds: [] })).toBe(true);
    expect(ruleMatches(rule({ categoryId: "siti_web" }), { ...job, categoryIds: [], serviceIds: [] })).toBe(false);
    expect(ruleMatches(rule({ serviceId: "ecommerce" }), { ...job, serviceIds: [] })).toBe(false);
  });
});
