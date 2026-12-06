import { eq } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { job, jobAssignee, note, user, type QuoteResponse } from "@/db/schema";
import { projectHref } from "@/domain/paths";
import { cleanPersonName, NAME_ERROR, NAME_MAX, NAME_TOO_LONG, personNameError } from "@/domain/person-name";
import { isTerminal, type Status } from "@/domain/status";
import { formatEuro, formatWhen } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { fireNotify, type Job } from "@/server/jobs";
import { getSettings } from "@/server/settings";
import { changeStatus, STALE_STATUS, type ChangeStatusResult } from "@/server/status";

export type QuoteDecision = "approve" | "reject";
export type QuoteChannel = "telefono" | "email" | "di_persona";
/** Lower-case channel wording for sentences ("via telefono"). */
export const CHANNEL_TEXT: Record<QuoteResponse["channel"], string> = {
  link: "link",
  telefono: "telefono",
  email: "email",
  di_persona: "di persona",
};

const DECISION_STATUS = { approve: "approvato", reject: "rifiutato" } as const;

export const QUOTE_MAX_CENTS = 100_000_000; // 1.000.000,00 €
export const QUOTE_DESCRIPTION_MAX = 2000;
export const QUOTE_NO_PENDING = "Nessun preventivo in attesa di risposta";
export const QUOTE_VIA_DIALOG =
  "Per passare a «Proposta inviata» usa «Invia preventivo»: servono importo e descrizione";
export const QUOTE_ANSWER_VIA_DIALOG =
  "Il preventivo attende la risposta del cliente: per approvarlo o rifiutarlo usa «Registra risposta»";

/**
 * Routing rules for generic status changes (changeStatusAction):
 * - "proposta_inviata" is reached only through sendQuote (amount + description);
 * - from "proposta_inviata", approvato / rifiutato only through respondToQuote or
 *   recordQuoteResponse, so the answer (who, how, when) is always recorded.
 * `from` is the status the operator saw; changeStatus rejects it when it is not the current one.
 * Returns the Italian reason, or null when the change is allowed.
 */
export function manualStatusError(to: Status, from?: Status): string | null {
  if (to === "proposta_inviata") return QUOTE_VIA_DIALOG;
  if (from === "proposta_inviata" && (to === "approvato" || to === "rifiutato")) return QUOTE_ANSWER_VIA_DIALOG;
  return null;
}

/** The current quote version awaits the customer's answer (the public form is shown). */
export function quoteAwaitingAnswer(j: Pick<Job, "status" | "quoteVersion" | "quoteResponse">): boolean {
  return (
    j.status === "proposta_inviata" &&
    j.quoteVersion > 0 &&
    !(j.quoteResponse && j.quoteResponse.version === j.quoteVersion)
  );
}

/**
 * Internal note text archiving a recorded answer before a revision clears it: version, amount,
 * decision, name, channel, IP, operator who recorded it, date and time (Europe/Rome).
 */
export function archivedResponseText(
  r: QuoteResponse,
  amountCents: number | null,
  nextVersion: number,
  recordedBy: string | null,
): string {
  const who = r.name ? ` da ${r.name}` : "";
  const amount = amountCents == null ? "" : ` (${formatEuro(amountCents)})`;
  const details = [
    `via ${CHANNEL_TEXT[r.channel] ?? r.channel}`,
    r.ip ? `IP ${r.ip}` : null,
    recordedBy ? `registrata da ${recordedBy}` : null,
    `il ${formatWhen(new Date(r.at))}`,
  ].filter(Boolean);
  return (
    `Risposta al preventivo v${r.version}${amount} archiviata per l'invio della versione ${nextVersion}: ` +
    `${r.decision}${who}, ${details.join(", ")}.`
  );
}

/** Throws UserError with the Italian message; returns the trimmed description. */
export function validateQuote(amountCents: number, description: string): string {
  if (!Number.isSafeInteger(amountCents)) throw new UserError("Importo non valido");
  if (amountCents <= 0) throw new UserError("L'importo deve essere maggiore di zero");
  if (amountCents > QUOTE_MAX_CENTS) throw new UserError(`L'importo non può superare ${formatEuro(QUOTE_MAX_CENTS)}`);
  const d = (typeof description === "string" ? description : "").trim();
  if (!d) throw new UserError("Scrivi la descrizione del preventivo");
  if (d.length > QUOTE_DESCRIPTION_MAX) {
    throw new UserError(`La descrizione può contenere al massimo ${QUOTE_DESCRIPTION_MAX} caratteri`);
  }
  return d;
}

function assigneeIds(db: Db, jobId: string): string[] {
  return db.select({ userId: jobAssignee.userId }).from(jobAssignee).where(eq(jobAssignee.jobId, jobId)).all().map((a) => a.userId);
}

function reload(db: Db, jobId: string): Job {
  return db.select().from(job).where(eq(job.id, jobId)).get()!;
}

// ---------------------------------------------------------------------------------------------
// Operator: send / revise
// ---------------------------------------------------------------------------------------------

export type SendQuoteInput = {
  jobId: string;
  amountCents: number;
  description: string;
  byUserId: string;
  /** Status the operator saw (stale page → STALE_STATUS, nothing written). */
  expectedFrom?: Status;
  /**
   * Quote version the operator saw (0 = none yet). Checked inside the status transaction, so the
   * same revision submitted twice (two tabs, a retry) creates one version, not two: STALE_STATUS.
   */
  expectedVersion?: number;
};
export type SendQuoteResult = ChangeStatusResult & { version: number };

/**
 * Sends (or revises) the quote: quoteVersion + 1, amount, description, quoteSentAt, previous
 * response cleared, status → proposta_inviata, and the `quoteTemplate` email ({{importo}},
 * {{preventivo}}, {{link}}). All job writes happen in one transaction with the status event.
 *
 * A recorded answer is never lost: before it is cleared it is archived, in the same transaction,
 * as an internal note in the job timeline (archivedResponseText). If anything fails, neither the
 * archive nor the revision is written.
 *
 * Revision while already in proposta_inviata: recorded as a same-status event
 * (from = to = proposta_inviata; the job page labels it "Preventivo aggiornato"), with its own email.
 * Older versions are then answered with "stale" by respondToQuote.
 */
export async function sendQuote(db: Db, input: SendQuoteInput, deps: Deps): Promise<SendQuoteResult> {
  const description = validateQuote(input.amountCents, input.description);
  const now = deps.now();
  let version = 0;
  const r = await changeStatus(
    db,
    {
      jobId: input.jobId,
      to: "proposta_inviata",
      byUserId: input.byUserId,
      sendEmail: true,
      expectedFrom: input.expectedFrom,
      allowSame: true,
      emailOverride: getSettings(db).quoteTemplate,
      inTransaction: (tx, current) => {
        if (isTerminal(current.status)) throw new UserError("Il progetto è chiuso: non si può inviare un preventivo");
        if (input.expectedVersion !== undefined && current.quoteVersion !== input.expectedVersion) throw new UserError(STALE_STATUS);
        version = current.quoteVersion + 1;
        const previous = current.quoteResponse;
        if (previous) {
          const recordedBy = previous.byUserId
            ? (tx.select({ name: user.name }).from(user).where(eq(user.id, previous.byUserId)).get()?.name ?? "utente rimosso")
            : null;
          tx.insert(note)
            .values({
              id: crypto.randomUUID(),
              jobId: current.id,
              authorId: input.byUserId,
              body: archivedResponseText(previous, current.quoteAmountCents, version, recordedBy),
              createdAt: now,
            })
            .run();
        }
        return {
          quoteAmountCents: input.amountCents,
          quoteDescription: description,
          quoteVersion: version,
          quoteSentAt: now,
          quoteResponse: null,
        };
      },
    },
    deps,
  );
  return { ...r, version };
}

// ---------------------------------------------------------------------------------------------
// Customer: public link
// ---------------------------------------------------------------------------------------------

export type RespondInput = {
  token: string;
  version: number;
  decision: QuoteDecision;
  name: string;
  ip: string | null;
  userAgent?: string | null;
};
/**
 * `closed` (beyond the brief's four): the quote is no longer awaiting an answer although nobody
 * answered this version (no quote yet, or the status was moved on, e.g. annullato). Nothing is written.
 */
export type RespondResultKind = "ok" | "already" | "stale" | "closed" | "not_found";
export type RespondResult = { result: RespondResultKind; job: Job | null };

const respondSchema = z.object({
  token: z.string().min(1).max(200),
  version: z.number().int().min(1),
  decision: z.enum(["approve", "reject"]),
  // control/format characters stripped; at least 2 letters (\p{L}); stored cleaned
  name: z
    .string({ error: NAME_ERROR })
    .refine((v) => personNameError(v) !== NAME_ERROR, NAME_ERROR)
    .refine((v) => personNameError(v) !== NAME_TOO_LONG, NAME_TOO_LONG)
    .transform(cleanPersonName)
    .pipe(z.string().max(NAME_MAX)),
  ip: z.string().max(100).nullable(),
  userAgent: z.string().nullish(),
});

/** Why `version` cannot be answered now, or null when it can. */
function blocked(j: Job, version: number): Exclude<RespondResultKind, "ok" | "not_found"> | null {
  if (j.quoteVersion === 0) return "closed";
  if (version !== j.quoteVersion) return "stale";
  if (j.quoteResponse && j.quoteResponse.version === j.quoteVersion) return "already";
  if (j.status !== "proposta_inviata") return "closed";
  return null;
}

class QuoteBlocked extends Error {
  constructor(readonly kind: Exclude<RespondResultKind, "ok" | "not_found">) {
    super(kind);
  }
}

/**
 * The customer approves or rejects quote `version` from `/s/<token>` (no session: the token and
 * the version are the authorisation). `ok` writes quoteResponse {decision, name, ip, at,
 * channel: "link", version}, moves the job to approvato | rifiutato (byCustomer; the customer
 * email follows the status template's emailEnabled) and notifies the assignees. A second answer
 * is `already` (the recorded outcome is returned, nothing written or notified). The checks are
 * repeated inside the status transaction, so two concurrent answers cannot both succeed.
 */
export async function respondToQuote(db: Db, rawInput: RespondInput, deps: Deps): Promise<RespondResult> {
  const input = respondSchema.parse(rawInput);
  const found = db.select().from(job).where(eq(job.publicToken, input.token)).get();
  if (!found) return { result: "not_found", job: null };
  const early = blocked(found, input.version);
  if (early) return { result: early, job: found };

  const decision = DECISION_STATUS[input.decision];
  const at = deps.now().getTime();
  try {
    await changeStatus(
      db,
      {
        jobId: found.id,
        to: decision,
        byUserId: null,
        byCustomer: true,
        sendEmail: true,
        inTransaction: (_tx, current) => {
          const kind = blocked(current, input.version);
          if (kind) throw new QuoteBlocked(kind);
          const response: QuoteResponse = { decision, name: input.name, at, channel: "link", version: input.version };
          if (input.ip) response.ip = input.ip;
          if (input.userAgent) response.userAgent = input.userAgent.slice(0, 300);
          return { quoteResponse: response };
        },
      },
      deps,
    );
  } catch (e) {
    if (e instanceof QuoteBlocked) return { result: e.kind, job: reload(db, found.id) };
    throw e;
  }

  const amount = found.quoteAmountCents == null ? "" : ` · ${formatEuro(found.quoteAmountCents)}`;
  fireNotify(deps, {
    userIds: assigneeIds(db, found.id),
    title: `Preventivo ${decision} · ${found.code}`,
    body: `${input.name}, dalla pagina pubblica${amount}`,
    url: projectHref(found.id),
  });
  return { result: "ok", job: reload(db, found.id) };
}

// ---------------------------------------------------------------------------------------------
// Operator: answer received by phone / email / in person
// ---------------------------------------------------------------------------------------------

export type RecordQuoteResponseInput = {
  jobId: string;
  decision: QuoteDecision;
  channel: QuoteChannel;
  byUserId: string;
  /** Default true; the status template's emailEnabled still applies. */
  sendEmail?: boolean;
  /** Quote version the operator saw; a newer one meanwhile → STALE_STATUS. */
  version?: number;
};

const recordSchema = z.object({
  jobId: z.string().min(1),
  decision: z.enum(["approve", "reject"], { error: "Scegli approvato o rifiutato" }),
  channel: z.enum(["telefono", "email", "di_persona"], { error: "Scegli il canale della risposta" }),
  byUserId: z.string().min(1),
  sendEmail: z.boolean().optional(),
  version: z.number().int().min(1).optional(),
});

/**
 * Records the customer's answer received outside the link: quoteResponse {decision, channel,
 * at, version, byUserId}, status → approvato | rifiutato by the operator; the other assignees are
 * notified. Requires a quote awaiting an answer.
 */
export async function recordQuoteResponse(
  db: Db,
  rawInput: RecordQuoteResponseInput,
  deps: Deps,
): Promise<ChangeStatusResult> {
  const input = recordSchema.parse(rawInput);
  const decision = DECISION_STATUS[input.decision];
  const at = deps.now().getTime();
  const seen = { code: "", amount: null as number | null }; // filled inside the transaction
  const r = await changeStatus(
    db,
    {
      jobId: input.jobId,
      to: decision,
      byUserId: input.byUserId,
      sendEmail: input.sendEmail ?? true,
      inTransaction: (_tx, current) => {
        if (input.version !== undefined && current.quoteVersion !== input.version) throw new UserError(STALE_STATUS);
        const kind = blocked(current, current.quoteVersion);
        if (kind === "already") throw new UserError("La risposta a questo preventivo è già registrata");
        if (kind) throw new UserError(QUOTE_NO_PENDING);
        seen.code = current.code;
        seen.amount = current.quoteAmountCents;
        return {
          quoteResponse: { decision, channel: input.channel, at, version: current.quoteVersion, byUserId: input.byUserId },
        };
      },
    },
    deps,
  );
  fireNotify(deps, {
    userIds: assigneeIds(db, input.jobId).filter((u) => u !== input.byUserId),
    title: `Preventivo ${decision} · ${seen.code}`,
    body: `Risposta ricevuta via ${CHANNEL_TEXT[input.channel]}${seen.amount == null ? "" : ` · ${formatEuro(seen.amount)}`}`,
    url: projectHref(input.jobId),
  });
  return r;
}
