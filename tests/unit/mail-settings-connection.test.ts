import { describe, expect, it, vi } from "vitest";
import {
  connectionCredentials,
  testAccountConnection,
  type ConnectionDeps,
  type ConnectionInput,
} from "@/app/(app)/posta/impostazioni/caselle/test-connection";
import { UserError } from "@/server/errors";
import { secretsKey, setup } from "./mail-drafts-kit";

const typed: ConnectionInput = {
  email: "info@example.com",
  username: "info@example.com",
  password: "scritta-ora",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapSecurity: "tls",
  smtpHost: "smtp.example.com",
  smtpPort: 587,
  smtpSecurity: "starttls",
};

const imapPort = (close = vi.fn(async () => {})) =>
  vi.fn(async () => ({ listFolders: async () => [{}, {}], close })) as unknown as ConnectionDeps["openImap"];

describe("«Prova connessione»", () => {
  it("tells IMAP and SMTP apart", async () => {
    const { db } = setup();
    const result = await testAccountConnection(db, typed, {
      openImap: imapPort(),
      testSmtp: async () => {
        throw new UserError("Password rifiutata dal server di uscita");
      },
    });
    expect(result.imap).toEqual({ ok: true, detail: "Accesso riuscito, 2 cartelle" });
    expect(result.smtp).toEqual({ ok: false, error: "Password rifiutata dal server di uscita" });
  });

  it("never shows the text of an unexpected error", async () => {
    const { db } = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await testAccountConnection(db, typed, {
      openImap: async () => {
        throw new Error("connect ECONNREFUSED imap.example.com scritta-ora");
      },
      testSmtp: async () => {},
    });
    expect(result.imap).toEqual({ ok: false, error: "Connessione IMAP non riuscita" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("scritta-ora");
    log.mockRestore();
  });

  it("uses the stored password only for the stored servers", () => {
    const { db, info } = setup();
    const saved = { ...typed, accountId: info, password: "" };
    expect(connectionCredentials(db, saved, { secretsKey }).password).toBe("segreta-per-i-test");
    for (const change of [{ imapHost: "evil.example.net" }, { smtpPort: 465 }, { username: "x@example.com" }, { smtpSecurity: "tls" as const }]) {
      expect(() => connectionCredentials(db, { ...saved, ...change }, { secretsKey })).toThrow(UserError);
    }
    expect(connectionCredentials(db, { ...saved, imapHost: "other.example.net", password: "nuova" }).password).toBe("nuova");
  });

  it("asks for the password of a new mailbox", () => {
    const { db } = setup();
    expect(() => connectionCredentials(db, { ...typed, password: "" })).toThrow("Inserisci la password");
  });
});
