import { revalidatePath } from "next/cache";
import { tFor } from "@/i18n/translate";
import settingsShared from "@/i18n/messages/settings-shared";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/lib/session";
import { readLimitedFormData } from "@/server/body-limit";
import { getBrandLogo, logoUrl, LOGO_MAX_BYTES, removeBrandLogo, saveBrandLogo } from "@/server/brand-logo";
import { publicBaseUrl } from "@/server/deps";
import { userMessage } from "@/server/errors";

// the file plus the multipart envelope
const BODY_LIMIT = Math.round(LOGO_MAX_BYTES * 1.1);

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Admin only: replaces the logo (multipart, field `file`). Answers `{ ok, logo }` or `{ error }` 400. */
export async function POST(req: Request) {
  const user = await requireAdmin();
  const locale = user.locale ?? "it";
  const t = tFor(settingsShared, locale);
  const form = await readLimitedFormData(req, BODY_LIMIT);
  if (!form.ok) {
    return json(form.status, {
      error: form.status === 413 ? t("routes.logoTooBig") : t("routes.uploadFailed"),
    });
  }
  const file = form.data.get("file");
  if (!(file instanceof File)) return json(400, { error: t("routes.selectFile") });
  try {
    const db = getDb();
    const logo = saveBrandLogo(
      db,
      { bytes: new Uint8Array(await file.arrayBuffer()), originalName: file.name, byUserId: user.id },
      { now: () => new Date() },
    );
    revalidatePath("/impostazioni", "layout");
    return json(200, {
      ok: true,
      logo: { width: logo.width, height: logo.height, originalName: logo.originalName, updatedAt: logo.updatedAt.toISOString(), url: logoUrl(publicBaseUrl(), logo) },
    });
  } catch (e) {
    return json(400, { error: userMessage(e, "settings/logo", locale) });
  }
}

/** Admin only: removes the logo (documents go back to the company name in text). */
export async function DELETE() {
  await requireAdmin();
  const db = getDb();
  if (getBrandLogo(db)) removeBrandLogo(db);
  revalidatePath("/impostazioni", "layout");
  return json(200, { ok: true });
}
