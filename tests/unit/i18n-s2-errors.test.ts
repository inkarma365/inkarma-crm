import { describe, expect, it } from "vitest";
import files from "@/i18n/messages/server-files";
import { ref, renderRef } from "@/i18n/ref";
import { passwordSchema, PASSWORD_SHORT } from "@/domain/users";
import { EMAIL_TAKEN, SELF_DEACTIVATE } from "@/server/users";
import { userError, userMessage } from "@/server/errors";

describe("server error translations", () => {
  it("renders file and reminder references in Croatian while keeping Italian messages", () => {
    const keys = ["message1", "message2", "message3", "message4", "message5", "message6", "message7", "message8", "reminderRetry", "reminderFailed"] as const;
    for (const key of keys) {
      const error = userError(files, key);
      expect(error.message).toBe(renderRef(ref(files, key), "it"));
      expect(userMessage(error, "test", "hr")).not.toBe(error.message);
    }
  });

  it("translates domain validation and preserves exported Italian constants", () => {
    const result = passwordSchema.safeParse("short");
    expect(result.success).toBe(false);
    if (!result.success) expect(userMessage(result.error, "test", "hr")).toContain("8");
    expect(PASSWORD_SHORT).toBe("La password deve avere almeno 8 caratteri");
    expect(EMAIL_TAKEN).toBe("Esiste già un utente con questa email");
    expect(SELF_DEACTIVATE).toBe("Non puoi disattivare il tuo account");
  });
});
