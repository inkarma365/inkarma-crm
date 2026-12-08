"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { RespondState } from "@/app/s/[token]/actions";
import { getDb } from "@/db/client";
import { isQuoteToken } from "@/domain/quote-token";
import { clientIp } from "@/lib/client-ip";
import { formatWhen } from "@/lib/format";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { customerQuoteAmount, respondToQuoteByLink } from "@/server/quote";

/**
 * Public action of `/preventivo-<token>`: NO session, the quote token is the authorisation and it
 * fixes the version (a `version` field, if sent, is ignored). FormData: token, decision, name.
 */
export async function respondToQuoteLinkAction(_prev: RespondState, form: FormData): Promise<RespondState> {
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const token = field("token");
  const decision = field("decision");
  if (!isQuoteToken(token) || (decision !== "approve" && decision !== "reject")) {
    return { kind: "error", error: "Richiesta non valida: ricarica la pagina e riprova" };
  }
  const h = await headers();
  let r;
  try {
    r = await respondToQuoteByLink(
      getDb(),
      { quoteToken: token, decision, name: field("name"), ip: clientIp(h), userAgent: h.get("user-agent") },
      getDeps(),
    );
  } catch (e) {
    return { kind: "error", error: userMessage(e, "respondToQuoteByLink") };
  }
  revalidatePath(`/preventivo/${token}`);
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
        // the newer version is answered from its own link: the form of this page stays off
        canRespond: false,
      };
    case "closed":
      return { kind: "closed" };
    default:
      return { kind: "not_found" };
  }
}
