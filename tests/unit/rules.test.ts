import { describe, expect, it } from "vitest";
import { matchAssignees, type Rule } from "@/domain/rules";

const rule = (o: Partial<Rule>): Rule => ({
  id: "r",
  workspace: "web",
  projectType: null,
  urgency: null,
  userIds: [],
  position: 0,
  enabled: true,
  ...o,
});
const job = { workspace: "web" as const, projectType: "ecommerce", urgency: "standard" as const };

describe("matchAssignees", () => {
  it("matches a projectType rule", () => {
    expect(matchAssignees([rule({ projectType: "ecommerce", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("unions matching rules without duplicates", () => {
    const rules = [
      rule({ projectType: "ecommerce", userIds: ["a", "b"] }),
      rule({ urgency: "standard", userIds: ["b", "c"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b", "c", "d"]).sort()).toEqual(["a", "b", "c"]);
  });
  it("falls back to all active users when nothing matches", () => {
    expect(matchAssignees([rule({ projectType: "landing", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("ignores disabled rules", () => {
    expect(matchAssignees([rule({ enabled: false, userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("removes deactivated users", () => {
    expect(matchAssignees([rule({ userIds: ["a", "x"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("ignores rules of another workspace and non-matching type/urgency", () => {
    const rules = [
      rule({ workspace: "mkt", userIds: ["a"] }),
      rule({ projectType: "x", userIds: ["a"] }),
      rule({ urgency: "emergenza", userIds: ["a"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("ruleMatches", () => {
  it("is the per-rule test used by matchAssignees", async () => {
    const { ruleMatches } = await import("@/domain/rules");
    expect(ruleMatches(rule({ projectType: "ecommerce" }), job)).toBe(true);
    expect(ruleMatches(rule({ projectType: "landing" }), job)).toBe(false);
    expect(ruleMatches(rule({ enabled: false }), job)).toBe(false);
    expect(ruleMatches(rule({ workspace: "mkt" }), job)).toBe(false);
    expect(ruleMatches(rule({ urgency: "standard" }), job)).toBe(true);
    expect(ruleMatches(rule({ urgency: "emergenza" }), job)).toBe(false);
    expect(ruleMatches(rule({}), { ...job, projectType: null })).toBe(true);
    expect(ruleMatches(rule({ projectType: "ecommerce" }), { ...job, projectType: null })).toBe(false);
  });
});
