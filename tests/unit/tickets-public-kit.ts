import { createHash, randomBytes } from "node:crypto";
import { vi } from "vitest";
import type { Db } from "@/db/client";
import { mailAccount } from "@/db/schema";
import { eq } from "drizzle-orm";
import { encryptSecret } from "@/domain/crypto";
import { decodePowPayload } from "@/domain/tickets/pow";
import type { OutgoingMail, SmtpPort } from "@/server/mail/send/smtp";
import { solvePow } from "@/components/tickets/public/pow-solver";
import { issueChallenge, type DnsResolver } from "@/server/tickets/antibot";
import type { PublicCtx } from "@/server/tickets/public";
import { NOW, ticketDb } from "./tickets-kit";

export const sha = (s: string): Uint8Array => createHash("sha256").update(s).digest();

/** A database with the support mailbox whose password can be decrypted (SECRETS_KEY is set for the file). */
export function publicDb(settings: Parameters<typeof ticketDb>[0] = {}): Db {
  process.env.SECRETS_KEY ??= randomBytes(32).toString("base64");
  const db = ticketDb(settings);
  db.update(mailAccount)
    .set({ passwordEnc: encryptSecret("smtp-secret-pw", process.env.SECRETS_KEY!, "mail_account:sup") })
    .where(eq(mailAccount.id, "sup"))
    .run();
  return db;
}

export type FakeSmtp = SmtpPort & { sent: OutgoingMail[]; fail: (e?: unknown) => void };

/** Collects what would be sent; `fail()` makes the next sends throw. */
export function fakeSmtp(): FakeSmtp {
  const sent: OutgoingMail[] = [];
  let failure: unknown = null;
  return {
    sent,
    fail: (e: unknown = new Error("boom smtp-secret-pw")) => {
      failure = e;
    },
    send: vi.fn(async (_account, mail) => {
      if (failure) throw failure;
      sent.push(mail);
      return { messageId: mail.messageId, accepted: mail.envelope.to, rejected: [] };
    }),
  };
}

/** The header block and the text of a sent message. */
export const rawOf = (m: OutgoingMail): string => m.raw.toString("utf8");

/** A challenge issued at `issuedAt`, solved like the browser does. */
export async function solved(db: Db, issuedAt: Date = NOW): Promise<{ challenge: string; nonce: string }> {
  const c = issueChallenge(db, issuedAt);
  const p = decodePowPayload(c.challenge.split(".")[0])!;
  const nonce = await solvePow({ salt: p.salt, bits: p.bits, sha256: sha, chunk: 50_000, yieldToUi: async () => {} });
  return { challenge: c.challenge, nonce: nonce! };
}

/** 5 seconds after `NOW`: past the 3 s minimum. */
export const LATER = new Date(NOW.getTime() + 5000);

export const dnsOk = {
  resolveMx: async () => [{ exchange: "mx.example.com", priority: 10 }],
  resolve4: async () => ["192.0.2.1"],
  resolve6: async () => [],
} as unknown as DnsResolver;

export const ctxFor = (smtp: SmtpPort, extra: Partial<PublicCtx> = {}): PublicCtx => ({
  ip: "203.0.113.7",
  now: LATER,
  smtp,
  baseUrl: "https://crm.example.com",
  dns: dnsOk,
  sendPush: vi.fn(async () => "ok" as const),
  ...extra,
});

export const formFields = {
  name: "Mario Rossi",
  email: "cliente@example.com",
  phone: "",
  company: "",
  domain: "",
  category: "sito",
  subject: "Il sito non si apre",
  description: "Da stamattina il sito mostra una pagina di errore quando provo ad aprirlo.",
  blocking: false,
  privacy: true,
  website: "",
};

export const pngBytes = (): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);

/** A header of the raw message (unfolded), or undefined. */
export function headerOf(m: OutgoingMail, name: string): string | undefined {
  const raw = rawOf(m);
  const block = raw.slice(0, raw.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ");
  const line = block.split("\r\n").find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line?.slice(name.length + 1).trim();
}
