/**
 * Opens a connected `ImapPort`: the in-memory fake when `MAIL_IMAP_TRANSPORT=fake` (tests, e2e),
 * imapflow otherwise. Loaded on demand so that neither reaches the bundles that do not need it.
 */
import type { AccountCredentials } from "@/server/mail/accounts";
import type { ImapPort } from "./types";

export * from "./types";

export async function openImap(account: AccountCredentials): Promise<ImapPort> {
  if (process.env.MAIL_IMAP_TRANSPORT === "fake") return (await import("./fake")).openFakeImap(account);
  return (await import("./imapflow")).openImapflow(account);
}
