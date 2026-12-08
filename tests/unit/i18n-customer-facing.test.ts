import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultTitle } from "@/components/files/share-draft";
import { browserLocale } from "@/components/pwa/browser-locale";

describe("text that reaches customers stays Italian", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("builds the default share title in Italian when no language is given", () => {
    expect(defaultTitle(["a.pdf", "b.pdf"])).toBe(defaultTitle(["a.pdf", "b.pdf"], "it"));
    expect(defaultTitle(["a.pdf", "b.pdf"])).not.toBe(defaultTitle(["a.pdf", "b.pdf"], "hr"));
  });

  it("keeps public pages Italian even with a Croatian cookie", () => {
    vi.stubGlobal("document", { cookie: "crm_locale=hr" });
    vi.stubGlobal("navigator", { language: "hr-HR", languages: ["hr-HR"] });
    vi.stubGlobal("location", { pathname: "/s/abc" });
    expect(browserLocale()).toBe("it");
    vi.stubGlobal("location", { pathname: "/oggi" });
    expect(browserLocale()).toBe("hr");
  });
});
