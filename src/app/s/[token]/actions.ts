"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { formatWhen } from "@/lib/format";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { isPublicToken } from "@/server/public-job";
import { customerQuoteAmount, quoteAwaitingAnswer, respondToQuote } from "@/server/quote";

/** What the customer page shows after an answer (amounts and dates preformatted, Europe/Rome). */
export type RespondState =
  | { kind: "idle" }
  | { kind: "error"; error: string }
  | { kind: "ok"; decision: "approvato" | "rifiutato" }
  | { kind: "already"; decision: "approvato" | "rifiutato"; at: string }
  /** `canRespond`: the newer version still awaits an answer (the form is shown again). */
  | { kind: "stale"; amount: string; canRespond: boolean }
  | { kind: "closed" }
  | { kind: "not_found" };

/**
 * Public action: NO session. The token (unguessable, from the page URL) and the quote version
 * (hidden field) are the only authorisation; respondToQuote re-checks both atomically.
 * FormData: token, version, decision ("approve" | "reject"), name.
 */
export async function respondToQuoteAction(_prev: RespondState, form: FormData): Promise<RespondState> {
  // only string fields: a File (multipart) or a missing field becomes "" and fails validation
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const token = field("token");
  const version = /^\d{1,9}$/.test(field("version")) ? Number(field("version")) : NaN;
  const decision = field("decision");
  const name = field("name");
  if (!isPublicToken(token) || !Number.isInteger(version) || (decision !== "approve" && decision !== "reject")) {
    return { kind: "error", error: "Richiesta non valida: ricarica la pagina e riprova" };
  }
  const h = await headers();
  let r;
  try {
    r = await respondToQuote(
      getDb(),
      { token, version, decision, name, ip: clientIp(h), userAgent: h.get("user-agent") },
      getDeps(),
    );
  } catch (e) {
    return { kind: "error", error: userMessage(e, "respondToQuote") };
  }
  revalidatePath(`/s/${token}`);
  const j = r.job;
  switch (r.result) {
    case "ok":
      return { kind: "ok", decision: decision === "approve" ? "approvato" : "rifiutato" };
    case "already":
      return { kind: "already", decision: j!.quoteResponse!.decision, at: formatWhen(new Date(j!.quoteResponse!.at)) };
    case "stale":
      return {
        kind: "stale",
        amount: j ? customerQuoteAmount(getDb(), j) : "",
        canRespond: !!j && quoteAwaitingAnswer(j),
      };
    case "closed":
      return { kind: "closed" };
    default:
      return { kind: "not_found" };
  }
}
