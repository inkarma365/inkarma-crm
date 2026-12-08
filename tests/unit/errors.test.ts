import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import "@/lib/zod-it";
import { vmsg } from "@/lib/zod-it";
import common from "@/i18n/messages/common";
import { IntakeFieldError, UserError, userError, userMessage } from "@/server/errors";

describe("userMessage", () => {
  it("keeps the Italian text of a plain UserError in every language", () => {
    expect(userMessage(new UserError("Utente non trovato"), "t")).toBe("Utente non trovato");
    expect(userMessage(new UserError("Utente non trovato"), "t", "hr")).toBe("Utente non trovato");
  });

  it("renders a userError() through its reference, Italian by default", () => {
    const e = userError(common, "error");
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe("Operazione non riuscita. Riprova tra poco.");
    expect(userMessage(e, "t")).toBe(e.message);
    expect(userMessage(e, "t", "hr")).toBe("Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka.");
  });

  it("translates zod issues: registered messages and zod defaults", () => {
    const schema = z.object({ n: z.string().min(2, vmsg(common, "error")), m: z.number() });
    const bad = schema.safeParse({ n: "a", m: 1 });
    expect(bad.success).toBe(false);
    expect(userMessage(bad.error, "t")).toBe("Operazione non riuscita. Riprova tra poco.");
    expect(userMessage(bad.error, "t", "hr")).toBe("Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka.");
    const type = schema.safeParse({ n: "ab", m: "x" });
    expect(userMessage(type.error, "t", "hr")).toBe("Neispravan unos: očekuje se broj");
  });

  it("answers generic and logs anything else", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(userMessage(new Error("boom"), "t")).toBe("Operazione non riuscita. Riprova tra poco.");
    expect(userMessage(new Error("boom"), "t", "hr")).toBe("Radnja nije uspjela. Pokušaj ponovno za nekoliko trenutaka.");
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it("IntakeFieldError carries an optional ref", () => {
    const ref = userError(common, "error").ref;
    expect(new IntakeFieldError("x", "m", ref).ref).toBe(ref);
    expect(new IntakeFieldError(null, "m").ref).toBeUndefined();
  });
});
