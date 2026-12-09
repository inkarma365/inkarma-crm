import { eq } from "drizzle-orm";
import { vmsg, z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, job, jobAssignee, note, user, type QuoteResponse } from "@/db/schema";
import { projectHref } from "@/domain/paths";
import { cleanPersonName, NAME_ERROR, NAME_MAX, NAME_TOO_LONG, personNameError } from "@/domain/person-name";
import { isTerminal, type Status } from "@/domain/status";
import { formatEuro, formatWhen } from "@/lib/format";
import { makeFormat } from "@/i18n/format";
import notifyErrors from "@/i18n/messages/notify-errors";
import notifyText from "@/i18n/messages/notify-text";
import { tFor } from "@/i18n/translate";
import { quoteValidUntil } from "@/domain/quote-follow-up";
import { formatQuoteAmount } from "@/domain/quote-totals";
import { quoteUrl } from "@/domain/quote-token";
import type { Locale } from "@/i18n/locales";
import type { Deps } from "@/server/deps";
import { userError } from "@/server/errors";
import { fireNotify, type Job } from "@/server/jobs";
import { renderQuotePdf } from "@/pdf/quote";
import { createQuoteLink, loadQuotePdfData, quoteLinkByToken } from "@/server/quote-link";
import { getSettings } from "@/server/settings";
import { BUTTON_PROPOSAL_QUOTE } from "@/server/email/content";
import { changeStatus, type ChangeStatusInput, type ChangeStatusResult } from "@/server/status";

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
export const QUOTE_NO_PENDING = notifyErrors.it.quote.noPending;
export const QUOTE_VIA_DIALOG = notifyErrors.it.quote.viaDialog;
export const QUOTE_ANSWER_VIA_DIALOG = notifyErrors.it.quote.answerViaDialog;

/**
 * Routing rules for generic status changes (changeStatusAction):
 * - "proposta_inviata" is reached only through sendQuote (amount + description);
 * - from "proposta_inviata", approvato / rifiutato only through respondToQuote or
 *   recordQuoteResponse, so the answer (who, how, when) is always recorded.
 * `from` is the status the operator saw; changeStatus rejects it when it is not the current one.
 * Returns the Italian reason, or null when the change is allowed.
 */
export function manualStatusError(to: Status, from?: Status, locale: Locale = "it"): string | null {
  const t = tFor(notifyErrors, locale);
  if (to === "proposta_inviata") return t("quote.viaDialog");
  if (from === "proposta_inviata" && (to === "approvato" || to === "rifiutato")) return t("quote.answerViaDialog");
  return null;
}

/**
 * A status change asked by a person or an agent (not the quote flow): `manualStatusError` is checked
 * inside the status transaction against the status the job really has, so a stale caller can never
 * skip the quote dialog. Throws UserError with the Italian reason (QUOTE_VIA_DIALOG / QUOTE_ANSWER_VIA_DIALOG).
 */
export function changeStatusManually(db: Db, input: ChangeStatusInput, deps: Deps): Promise<ChangeStatusResult> {
  const hook = input.inTransaction;
  return changeStatus(
    db,
    {
      ...input,
      inTransaction: (tx, current) => {
        const extras = hook?.(tx, current); // the caller's own checks first (the API's If-Match)
        const blocked = manualStatusError(input.to, current.status);
        if (blocked) throw userError(notifyErrors, blocked === QUOTE_VIA_DIALOG ? "quote.viaDialog" : "quote.answerViaDialog");
        return extras;
      },
    },
    deps,
  );
}

/** The job's quote amount as its customer reads it ("… + IVA" / "… IVA inclusa"); "" without a quote. */
export function customerQuoteAmount(db: Db, j: Pick<Job, "customerId" | "quoteAmountCents">): string {
  if (j.quoteAmountCents == null) return "";
  const kind = db.select({ kind: customer.kind }).from(customer).where(eq(customer.id, j.customerId)).get()?.kind ?? "azienda";
  return formatQuoteAmount(j.quoteAmountCents, kind, getSettings(db).quote.vatRate);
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
// i18n: data (the archived note is stored in Italian)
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
  if (!Number.isSafeInteger(amountCents)) throw userError(notifyErrors, "quote.amountInvalid");
  if (amountCents <= 0) throw userError(notifyErrors, "quote.amountPositive");
  if (amountCents > QUOTE_MAX_CENTS) {
    throw userError(notifyErrors, "quote.amountMax", { max: formatEuro(QUOTE_MAX_CENTS) });
  }
  const d = (typeof description === "string" ? description : "").trim();
  if (!d) throw userError(notifyErrors, "quote.descriptionRequired");
  if (d.length > QUOTE_DESCRIPTION_MAX) {
    throw userError(notifyErrors, "quote.descriptionLong", { max: QUOTE_DESCRIPTION_MAX });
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
  /** Attach the quote PDF to the email (default false; the send dialog passes the choice). */
  attachPdf?: boolean;
};
export type SendQuoteResult = ChangeStatusResult & { version: number; token: string };

/** `Preventivo-<code>-v<version>.pdf`. */
export const quotePdfFilename = (code: string, version: number) => `Preventivo-${code}-v${version}.pdf`;

/**
 * Sends (or revises) the quote: quoteVersion + 1, amount, description, quoteSentAt, previous
 * response cleared, status → proposta_inviata, a `quote_link` of this version, and the
 * `quoteTemplate` email ({{importo}}, {{preventivo}}; {{link}} is the `/preventivo-<token>` page,
 * {{link_progetto}} the project page; the PDF is attached with `attachPdf`). All job writes happen
 * in one transaction with the status event and the link.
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
  let token = "";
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
        if (isTerminal(current.status)) throw userError(notifyErrors, "quote.projectClosed");
        if (input.expectedVersion !== undefined && current.quoteVersion !== input.expectedVersion) throw userError(notifyErrors, "job.stale");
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
        token = createQuoteLink(tx, {
          jobId: current.id,
          version,
          amountCents: input.amountCents,
          description,
          sentAt: now,
          sentById: input.byUserId,
          pdfAttached: !!input.attachPdf,
        });
        return {
          quoteAmountCents: input.amountCents,
          quoteDescription: description,
          quoteVersion: version,
          quoteSentAt: now,
          quoteResponse: null,
        };
      },
      emailExtras: () => ({
        link: quoteUrl(deps.baseUrl, token),
        buttonLabel: BUTTON_PROPOSAL_QUOTE,
        attachments: input.attachPdf
          ? async () => {
              const link = quoteLinkByToken(db, token)!;
              const data = loadQuotePdfData(db, link.id, deps.baseUrl)!;
              return [
                {
                  filename: quotePdfFilename(data.code, version),
                  content: await renderQuotePdf(data),
                  contentType: "application/pdf",
                },
              ];
            }
          : undefined,
      }),
    },
    deps,
  );
  return { ...r, version, token };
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
  return respondToQuoteForJob(db, found, input, deps);
}

export type RespondByLinkInput = Omit<RespondInput, "token" | "version"> & { quoteToken: string };

/**
 * Same as respondToQuote, from `/preventivo-<token>`: the quote link resolves the job and fixes the
 * version (the client cannot choose another one), so an answer from a superseded version is `stale`.
 */
export async function respondToQuoteByLink(db: Db, rawInput: RespondByLinkInput, deps: Deps): Promise<RespondResult> {
  const { quoteToken, ...rest } = rawInput;
  const link = quoteLinkByToken(db, quoteToken);
  if (!link) return { result: "not_found", job: null };
  const input = respondSchema.parse({ ...rest, token: link.token, version: link.version });
  const found = db.select().from(job).where(eq(job.id, link.jobId)).get();
  return respondToQuoteForJob(db, found, input, deps);
}

async function respondToQuoteForJob(
  db: Db,
  found: Job | undefined,
  input: z.infer<typeof respondSchema>,
  deps: Deps,
): Promise<RespondResult> {
  if (!found) return { result: "not_found", job: null };
  const early = blocked(found, input.version);
  if (early) return { result: early, job: found };

  const decision = DECISION_STATUS[input.decision];
  const at = deps.now().getTime();
  const validityDays = getSettings(db).quote.validityDays;
  let afterExpiry = false;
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
          // a late answer is still accepted (a yes is never lost) but flagged for the team
          const until = current.quoteSentAt ? quoteValidUntil(current.quoteSentAt, validityDays) : null;
          if (until && at > until.getTime()) {
            response.afterExpiry = true;
            afterExpiry = true;
          }
          return { quoteResponse: response };
        },
      },
      deps,
    );
  } catch (e) {
    if (e instanceof QuoteBlocked) return { result: e.kind, job: reload(db, found.id) };
    throw e;
  }

  fireNotify(deps, {
    userIds: assigneeIds(db, found.id),
    text: (locale) => {
      const t = tFor(notifyText, locale);
      const key =
        decision === "rifiutato" ? "quote.rejectedTitle" : afterExpiry ? "quote.approvedLateTitle" : "quote.approvedTitle";
      const amount = found.quoteAmountCents == null ? "" : ` · ${makeFormat(locale).euro(found.quoteAmountCents)}`;
      return { title: t(key, { code: found.code }), body: `${t("quote.fromPage", { name: input.name })}${amount}` };
    },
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
  decision: z.enum(["approve", "reject"], { error: vmsg(notifyErrors, "quote.decisionInvalid") }),
  channel: z.enum(["telefono", "email", "di_persona"], { error: vmsg(notifyErrors, "quote.channelInvalid") }),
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
        if (input.version !== undefined && current.quoteVersion !== input.version) throw userError(notifyErrors, "job.stale");
        const kind = blocked(current, current.quoteVersion);
        if (kind === "already") throw userError(notifyErrors, "quote.alreadyAnswered");
        if (kind) throw userError(notifyErrors, "quote.noPending");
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
    text: (locale) => {
      const t = tFor(notifyText, locale);
      return {
        title: t(decision === "approvato" ? "quote.approvedTitle" : "quote.rejectedTitle", { code: seen.code }),
        body: `${t(`quote.received.${input.channel}`)}${seen.amount == null ? "" : ` · ${makeFormat(locale).euro(seen.amount)}`}`,
      };
    },
    url: projectHref(input.jobId),
  });
  return r;
}
