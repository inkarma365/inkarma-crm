/**
 * «Prova connessione» of a mailbox, saved or still being typed: IMAP and SMTP separately, each with
 * an Italian outcome that never carries hosts, users or passwords. SERVER ONLY (called by actions.ts
 * after `requireAdmin()`); nothing is stored.
 */
import type { Db } from "@/db/client";
import { accountUpdateSchema } from "@/domain/mail/validation";
import { UserError } from "@/server/errors";
import { getAccountCredentials, type AccountCredentials } from "@/server/mail/accounts";
import { openImap } from "@/server/mail/imap";
import { testSmtpConnection } from "@/server/mail/send/smtp";

export type ConnectionCheck = { ok: true; detail: string } | { ok: false; error: string };
export type ConnectionTest = { imap: ConnectionCheck; smtp: ConnectionCheck };

export type ConnectionInput = {
  /** A saved mailbox: an empty password means «the stored one». */
  accountId?: string;
  email: string;
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: "tls" | "starttls";
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: "tls" | "starttls";
};

export type ConnectionDeps = {
  openImap?: typeof openImap;
  testSmtp?: (account: AccountCredentials) => Promise<void>;
  secretsKey?: string;
};

const SERVER_FIELDS = ["imapHost", "imapPort", "imapSecurity", "smtpHost", "smtpPort", "smtpSecurity", "username"] as const;

/** The connection to try. The stored password only ever goes to the stored servers and user. */
export function connectionCredentials(db: Db, input: ConnectionInput, deps: ConnectionDeps = {}): AccountCredentials {
  const { accountId, email, password, ...servers } = input;
  const parsed = accountUpdateSchema.parse({ ...servers, ...(email ? { email } : {}), password });
  for (const field of SERVER_FIELDS) if (parsed[field] === undefined) throw new UserError("Compila tutti i campi del server");

  let secret = parsed.password ?? "";
  if (!secret) {
    if (!accountId) throw new UserError("Inserisci la password");
    const stored = getAccountCredentials(db, accountId, { secretsKey: deps.secretsKey });
    if (SERVER_FIELDS.some((f) => f !== "imapSecurity" && f !== "smtpSecurity" && parsed[f] !== stored[f])) {
      throw new UserError("Hai cambiato server, porta o nome utente: per provarli reinserisci la password");
    }
    // nor over a weaker channel than the one it is stored for
    if (parsed.imapSecurity !== stored.imapSecurity || parsed.smtpSecurity !== stored.smtpSecurity) {
      throw new UserError("Hai cambiato il tipo di sicurezza: per provarlo reinserisci la password");
    }
    secret = stored.password;
  }

  return {
    id: accountId ?? "prova",
    name: "",
    email: parsed.email ?? parsed.username!,
    displayName: "",
    imapHost: parsed.imapHost!,
    imapPort: parsed.imapPort!,
    imapSecurity: parsed.imapSecurity!,
    smtpHost: parsed.smtpHost!,
    smtpPort: parsed.smtpPort!,
    smtpSecurity: parsed.smtpSecurity!,
    username: parsed.username!,
    signature: "",
    syncDays: 7,
    password: secret,
  };
}

/** `ImapError` and `SmtpError` are `UserError`s with safe sentences; anything else stays generic. */
function failure(e: unknown, protocol: "IMAP" | "SMTP"): ConnectionCheck {
  if (e instanceof UserError) return { ok: false, error: e.message };
  console.error(`[mail:test-connection] ${protocol}: ${e instanceof Error ? e.name : "errore"}`);
  return { ok: false, error: `Connessione ${protocol} non riuscita` };
}

export async function testAccountConnection(db: Db, input: ConnectionInput, deps: ConnectionDeps = {}): Promise<ConnectionTest> {
  const credentials = connectionCredentials(db, input, deps);

  const imap = async (): Promise<ConnectionCheck> => {
    try {
      const port = await (deps.openImap ?? openImap)(credentials);
      try {
        const folders = await port.listFolders();
        return { ok: true, detail: `Accesso riuscito, ${folders.length} cartelle` };
      } finally {
        await port.close().catch(() => {});
      }
    } catch (e) {
      return failure(e, "IMAP");
    }
  };

  const smtp = async (): Promise<ConnectionCheck> => {
    try {
      await (deps.testSmtp ?? testSmtpConnection)(credentials);
      return { ok: true, detail: "Accesso riuscito" };
    } catch (e) {
      return failure(e, "SMTP");
    }
  };

  // one after the other: two failed logins at the same instant look like an attack to the server
  return { imap: await imap(), smtp: await smtp() };
}
