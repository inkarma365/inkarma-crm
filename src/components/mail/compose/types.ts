/** What the composer screens exchange with `posta/compose-actions.ts`. Types only (client-safe). */
import type { Address, MailboxColor, SkillMode } from "@/domain/mail/types";
import type { DraftView } from "@/server/mail/drafts";

export type { DraftView };

export type ComposeSkill = {
  id: string;
  name: string;
  /** null = not assigned to the mailbox (administrators may add it to one draft). */
  mode: SkillMode | null;
};

export type ComposeAccount = {
  id: string;
  name: string;
  email: string;
  displayName: string;
  color: MailboxColor;
  monogram: string;
  signature: string;
  enabled: boolean;
  aiEnabled: boolean;
  /** The model that writes this mailbox's drafts. */
  model: string;
  /** Knowledge base documents read before every draft. */
  kbCount: number;
  skills: ComposeSkill[];
  /** The mailbox's «Inviata» folder, once known. */
  sentFolderId: string | null;
};

export type ComposeContext = {
  aiConfigured: boolean;
  accounts: ComposeAccount[];
};

export type ModelChoice = { id: string; name: string };

/** The editable part of a draft. */
export type Fields = {
  accountId: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  body: string;
};

export type Failure = { ok: false; error: string; stale?: boolean };
/** `now` is the server's clock, to count down without trusting the browser's. */
export type DraftReply = { ok: true; draft: DraftView; now: number } | Failure;
