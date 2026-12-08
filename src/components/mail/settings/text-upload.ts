/** Reading a `.md` or `.txt` file chosen in the browser into the knowledge base editor. */
import { MAIL_LIMITS } from "@/domain/mail/validation";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/mailset-kb-documents";
import { tFor } from "@/i18n/translate";

export type TextUpload = { ok: true; title: string; text: string } | { ok: false; error: string };

export async function readTextUpload(
  file: { name: string; size: number; text: () => Promise<string> },
  locale: Locale = "it",
): Promise<TextUpload> {
  const t = tFor(messages, locale);
  if (!/\.(md|markdown|txt)$/i.test(file.name)) return { ok: false, error: t("upload.wrongType") };
  // UTF-8 takes at most 4 bytes per character
  if (file.size > MAIL_LIMITS.kbContent * 4) return { ok: false, error: t("upload.tooLong") };
  const text = (await file.text()).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (text.includes("\u0000")) return { ok: false, error: t("upload.notText") };
  if (text.length > MAIL_LIMITS.kbContent) return { ok: false, error: t("upload.tooLong") };
  const title = file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, MAIL_LIMITS.kbTitle);
  return { ok: true, title, text };
}
