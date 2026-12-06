import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { device, job, jobDevice, statusEvent } from "@/db/schema";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import type { Settings } from "@/domain/defaults";
import { deviceTypeLabel } from "@/domain/intake";
import type { Status } from "@/domain/status";
import { getSettings } from "@/server/settings";

/** Public tokens are 32 random bytes in base64url (43 chars); anything else is not looked up. */
const TOKEN_RE = /^[\w-]{20,100}$/;

export function isPublicToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

export type PublicJob = {
  code: string;
  workspace: Workspace;
  workspaceLabel: string;
  status: Status;
  statusChangedAt: Date;
  createdAt: Date;
  devices: { type: string; brand: string | null; model: string | null }[];
  /** Oldest first; `revised` marks a revised quote (preventivo_inviato → preventivo_inviato). */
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
 * Everything the customer page `/s/<token>` may show, and nothing else: code, workspace,
 * device type/brand/model, status history with dates, the quote,
 * and the company contacts.
 * No ids, serials, secret, notes, problem description, customer contacts or operator names.
 */
export function loadPublicJob(db: Db, token: string): PublicJob | null {
  if (!isPublicToken(token)) return null;
  const j = db.select().from(job).where(eq(job.publicToken, token)).get();
  if (!j) return null;

  const devices = db
    .select({ type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, j.id))
    .orderBy(asc(jobDevice.position))
    .all()
    .map((d) => ({ type: deviceTypeLabel(d.type), brand: d.brand, model: d.model }));

  const timeline = db
    .select({ from: statusEvent.from, to: statusEvent.to, at: statusEvent.at })
    .from(statusEvent)
    .where(eq(statusEvent.jobId, j.id))
    .orderBy(asc(statusEvent.at), asc(sql`rowid`)) // rowid: insertion order for equal timestamps
    .all()
    .map((e) => ({ status: e.to, at: e.at, revised: e.from === e.to }));

  const answered = j.quoteResponse && j.quoteResponse.version === j.quoteVersion ? j.quoteResponse : null;
  const canRespond = j.status === "preventivo_inviato" && !answered;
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
    workspace: j.workspace,
    workspaceLabel: WORKSPACES[j.workspace].label,
    status: j.status,
    statusChangedAt: j.statusChangedAt,
    createdAt: j.createdAt,
    devices,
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
