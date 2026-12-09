import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { parseEuro } from "@/domain/money";
import { getLocale, getT } from "@/i18n/server";
import customersDocuments from "@/i18n/messages/customers-documents";
import { getSessionUser } from "@/lib/session";
import { readLimitedFormData } from "@/server/body-limit";
import { DOCUMENT_MAX_BYTES, saveCustomerDocument } from "@/server/customer-documents";
import { userMessage } from "@/server/errors";

// Server actions are capped at 9 MB (next.config.ts), documents go up to 15 MB: a plain multipart
// POST with its own explicit limit. Multipart overhead (fields, boundaries) fits in 512 KB.
const BODY_LIMIT = DOCUMENT_MAX_BYTES + 512 * 1024;

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : undefined);

/** Same-site only: the cookie is SameSite=Lax already, this refuses a cross-origin form post as well. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

/**
 * Upload of a customer document (multipart: customerId, file, category, title, docDate, amount,
 * quoteStatus, notes). Session required. Answers `{ ok: true, id }` or `{ ok: false, error }`.
 */
export async function POST(req: Request) {
  const t = await getT(customersDocuments);
  const user = await getSessionUser();
  if (!user) return json(401, { ok: false, error: t("api.unauthorized") });
  if (!sameOrigin(req)) return json(403, { ok: false, error: t("errors.invalidRequest") });
  const form = await readLimitedFormData(req, BODY_LIMIT);
  if (!form.ok) {
    return form.status === 413
      ? json(413, { ok: false, error: t("tooLarge") })
      : json(400, { ok: false, error: t("api.uploadIncomplete") });
  }
  const f = form.data;
  const file = f.get("file");
  const customerId = text(f.get("customerId"));
  if (!(file instanceof File) || !customerId || customerId.length > 100) return json(400, { ok: false, error: t("errors.invalidRequest") });
  const amountRaw = text(f.get("amount"))?.trim();
  let amountCents: number | null = null;
  if (amountRaw) {
    amountCents = parseEuro(amountRaw);
    if (amountCents === null) return json(400, { ok: false, error: t("errors.invalidAmount") });
  }
  try {
    const doc = saveCustomerDocument(
      getDb(),
      {
        customerId,
        file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name, mime: file.type },
        category: text(f.get("category")) as never,
        title: text(f.get("title")) ?? "",
        docDate: text(f.get("docDate")),
        amountCents,
        quoteStatus: (text(f.get("quoteStatus")) || undefined) as never,
        notes: text(f.get("notes")),
      },
      user.id,
    );
    revalidatePath(`/clienti/${customerId}`);
    return json(200, { ok: true, id: doc.id });
  } catch (e) {
    return json(400, { ok: false, error: userMessage(e, "saveCustomerDocument", await getLocale()) });
  }
}
