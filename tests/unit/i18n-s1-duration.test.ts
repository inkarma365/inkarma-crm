import { describe, expect, it } from "vitest";
import { recoveryMessage } from "@/i18n/notify-duration";

describe("localized recovery messages", () => {
  it("preserves Italian formatting", () => {
    expect(recoveryMessage(0, "it", "health")).toBe("Disservizio durato meno di un minuto");
    expect(recoveryMessage(65, "it", "health")).toBe("Disservizio durato 1 h 05 min");
    expect(recoveryMessage(65, "it", "siteAtLeast")).toBe("Disservizio durato almeno 1 h 5 min");
    expect(recoveryMessage(1500, "it", "health")).toBe("Disservizio durato 1 g 1 h");
  });
  it("declines Croatian units for one, few and other", () => {
    expect(recoveryMessage(1, "hr", "health")).toBe("Prekid je trajao 1 minutu");
    expect(recoveryMessage(2, "hr", "health")).toBe("Prekid je trajao 2 minute");
    expect(recoveryMessage(5, "hr", "health")).toBe("Prekid je trajao 5 minuta");
    expect(recoveryMessage(61, "hr", "health")).toBe("Prekid je trajao 1 sat 1 minutu");
    expect(recoveryMessage(122, "hr", "siteAtLeast")).toBe("Prekid je trajao najmanje 2 sata 2 minute");
    expect(recoveryMessage(1500, "hr", "health")).toBe("Prekid je trajao 1 dan 1 sat");
    expect(recoveryMessage(3000, "hr", "health")).toBe("Prekid je trajao 2 dana 2 sata");
  });
});
