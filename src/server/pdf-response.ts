import apiMessages from "@/i18n/messages/server-api";
import { tFor } from "@/i18n/translate";
import { UserError, userMessage } from "@/server/errors";
import { requestLocale } from "@/server/files/http";

const noStore = { "Cache-Control": "no-store" };

export const jsonError = (status: number, error: string) => Response.json({ error }, { status, headers: noStore });

/** Inline PDF response (opens in the browser's viewer; never cached: it carries customer data). */
export function pdfResponse(buf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buf.length),
      "Content-Disposition": `inline; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
      ...noStore,
    },
  });
}

/** Renders a PDF (the route checked that the job exists): 422 for a UserError, 500 (logged) otherwise. */
export async function renderPdf(render: () => Promise<Buffer>, filename: string, context: string): Promise<Response> {
  try {
    return pdfResponse(await render(), filename);
  } catch (e) {
    if (e instanceof UserError) return jsonError(422, userMessage(e, context, await requestLocale()));
    console.error(`[${context}]`, e);
    return jsonError(500, tFor(apiMessages, await requestLocale())("pdfFailed"));
  }
}
