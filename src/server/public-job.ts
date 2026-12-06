import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, statusEvent } from "@/db/schema";
import { deadlineLabel } from "@/domain/calendar";
import { projectTypeLabel, WORKSPACES, type Workspace } from "@/domain/catalog";
import type { Settings } from "@/domain/defaults";
import { phaseIndex, type Status } from "@/domain/status";
import { getSettings } from "@/server/settings";

/** Public tokens are 32 random bytes in base64url (43 chars); anything else is not looked up. */
const TOKEN_RE = /^[\w-]{20,100}$/;

export function isPublicToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

export type PublicJob = {
  code: string;
  title: string;
  workspace: Workspace;
  /** Work line label ("Siti ed e-commerce"). */
  workspaceLabel: string;
  /** Project type label ("Sito vetrina"), "" when none. */
  typeLabel: string;
  status: Status;
  /** Index (0-5) of the last phase reached in `PROJECT_PHASES`; -1 for rifiutato / annullato. */
  phaseIndex: number;
  statusChangedAt: Date;
  createdAt: Date;
  /** Expected delivery, Rome day `YYYY-MM-DD`, or null. */
  deadline: string | null;
  /** "24 dicembre 2026", or null. */
  deadlineLabel: string | null;
  /** Oldest first; `revised` marks a revised quote (proposta_inviata → proposta_inviata). */
  timeline: { status: Status; at: Date; revised: boolean }[];
  /** A quote was ever sent: the page keeps the quote panel mounted (outcome messages survive). */
  hasQuote: boolean;
  /**
   * Shown while the quote awaits an answer, or once the current version has one.
   * `response` carries no name, IP or channel.
   */
  quote: {
    amountCents: number;
    description: string;
    version: number;
    sentAt: Date | null;
    canRespond: boolean;
    response: { decision: "approvato" | "rifiutato"; at: Date } | null;
  } | null;
  company: Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
};

/**
 * Everything the customer page `/s/<token>` may show, and nothing else: code, title, work line and
 * type, status with phase, expected delivery, status history with dates, the quote and the company
 * contacts. No ids, internal notes, the brief, customer contacts, domain or operator names.
 */
export function loadPublicJob(db: Db, token: string): PublicJob | null {
  if (!isPublicToken(token)) return null;
  const j = db.select().from(job).where(eq(job.publicToken, token)).get();
  if (!j) return null;

  const timeline = db
    .select({ from: statusEvent.from, to: statusEvent.to, at: statusEvent.at })
    .from(statusEvent)
    .where(eq(statusEvent.jobId, j.id))
    .orderBy(asc(statusEvent.at), asc(sql`rowid`)) // rowid: insertion order for equal timestamps
    .all()
    .map((e) => ({ status: e.to, at: e.at, revised: e.from === e.to }));

  const answered = j.quoteResponse && j.quoteResponse.version === j.quoteVersion ? j.quoteResponse : null;
  const canRespond = j.status === "proposta_inviata" && !answered;
  const quote =
    j.quoteVersion > 0 && j.quoteAmountCents != null && (canRespond || answered)
      ? {
          amountCents: j.quoteAmountCents,
          description: j.quoteDescription ?? "",
          version: j.quoteVersion,
          sentAt: j.quoteSentAt,
          canRespond,
          response: answered ? { decision: answered.decision, at: new Date(answered.at) } : null,
        }
      : null;

  const settings = getSettings(db);
  const c = settings.company;
  return {
    code: j.code,
    title: j.title,
    workspace: j.workspace,
    workspaceLabel: WORKSPACES[j.workspace].label,
    typeLabel: j.category ? projectTypeLabel(j.workspace, j.category) : "",
    status: j.status,
    phaseIndex: phaseIndex(j.status),
    statusChangedAt: j.statusChangedAt,
    createdAt: j.createdAt,
    deadline: j.deadline,
    deadlineLabel: j.deadline ? deadlineLabel(j.deadline) : null,
    timeline,
    hasQuote: j.quoteVersion > 0,
    quote,
    company: {
      name: c.name,
      legalName: c.legalName,
      vat: c.vat,
      address: c.address,
      phone: c.phone,
      email: c.email,
      website: c.website,
    },
  };
}
