import { describe, expect, it } from "vitest";
import { legacyListHref } from "@/domain/paths";

describe("legacyListHref", () => {
  it("adds the category and keeps the other params (tipo becomes servizio)", () => {
    expect(legacyListHref("siti_web", { stato: "tutte", q: "rossi", tipo: "ecommerce" })).toBe(
      "/progetti?categoria=siti_web&stato=tutte&q=rossi&servizio=ecommerce",
    );
  });
  it("handles repeated and empty params; an own categoria does not duplicate", () => {
    expect(legacyListHref("marketing", { categoria: "ai", servizio: ["seo", "adv"], q: undefined })).toBe(
      "/progetti?categoria=marketing&servizio=seo&servizio=adv",
    );
  });
});
