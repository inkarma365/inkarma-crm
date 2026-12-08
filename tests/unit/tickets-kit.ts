import type { Db } from "@/db/client";
import { mailAccount, mailAccountAccess, user } from "@/db/schema";
import type { MailUser } from "@/server/mail/access";
import { updateSettings } from "@/server/settings";
import { createTestDb } from "../helpers/db";

export const NOW = new Date("2026-12-02T09:00:00Z"); // Wednesday 10:00 in Rome
export const admin: MailUser = { id: "admin", role: "admin" };
export const op1: MailUser = { id: "op1", role: "user" }; // has access to the support mailbox
export const op2: MailUser = { id: "op2", role: "user" }; // has access
export const outsider: MailUser = { id: "outsider", role: "user" }; // no access

/** A database with users, a support mailbox («sup») and the tickets settings enabled on it. */
export function ticketDb(settings: Parameters<typeof updateSettings>[1]["tickets"] = {}): Db {
  const db = createTestDb();
  for (const [id, role, banned] of [["admin", "admin", false], ["op1", "user", false], ["op2", "user", false], ["outsider", "user", false], ["gone", "user", true]] as const) {
    db.insert(user).values({ id, name: id, email: `${id}@example.com`, role, banned }).run();
  }
  db.insert(mailAccount)
    .values({
      id: "sup", name: "Supporto", email: "supporto@example.com", displayName: "Assistenza", color: "indaco", monogram: "Su",
      imapHost: "imap.example.com", imapPort: 993, imapSecurity: "tls", smtpHost: "smtp.example.com", smtpPort: 465, smtpSecurity: "tls",
      username: "supporto@example.com", passwordEnc: "x", createdAt: NOW, updatedAt: NOW,
    })
    .run();
  db.insert(mailAccountAccess).values([
    { accountId: "sup", userId: "op1", notify: true },
    { accountId: "sup", userId: "op2", notify: true },
    { accountId: "sup", userId: "gone", notify: true },
  ]).run();
  updateSettings(db, { tickets: { enabled: true, accountId: "sup", ...settings } }, NOW);
  return db;
}

export const webInput = {
  channel: "web" as const,
  status: "da_confermare" as const,
  subject: "Il sito non si apre",
  requesterName: "Mario Rossi",
  requesterEmail: "cliente@example.com",
  body: "Da stamattina il sito mostra un errore.",
};

export const emailInput = { ...webInput, channel: "email" as const, status: "nuovo" as const };
