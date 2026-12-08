import { describe, expect, it } from "vitest";
import { LookupError } from "@/server/domain-lookup/errors";
import { DriveNotFoundError, driveNotFound } from "@/server/files/paths";
import { userMessage } from "@/server/errors";
import { SMTP_MISSING } from "@/server/mailer";
import { localizeStoredError } from "@/server/stored-errors";

describe("server texts shown to an operator", () => {
  it("translates stored errors and keeps unknown ones", () => {
    const stored = new LookupError("timeout").message;
    expect(localizeStoredError(stored, "it")).toBe(stored);
    expect(localizeStoredError(stored, "hr")).toBe("Registar ne odgovara (istek vremena)");
    expect(localizeStoredError(SMTP_MISSING, "hr")).toMatch(/^E-mail nije postavljen/);
    expect(localizeStoredError("altro", "hr")).toBe("altro");
  });

  it("every lookup error code has its translation", () => {
    for (const code of ["not_found", "rate_limited", "timeout", "unsupported", "network", "parse", "disabled", "invalid"] as const) {
      const text = new LookupError(code).message;
      expect(localizeStoredError(text, "hr"), code).not.toBe(text);
    }
  });

  it("translates a folder-not-found error with its own wording", () => {
    const e = driveNotFound("drive.entryGone", { name: "a.txt" });
    expect(e).toBeInstanceOf(DriveNotFoundError);
    expect(e.message).toBe("«a.txt» non esiste più");
    expect(userMessage(e, "test", "hr")).toBe("„a.txt“ više ne postoji");
  });
});
