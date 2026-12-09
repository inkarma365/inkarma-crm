import { formatMailDateFull } from "@/components/mail/primitives";
import type { Locale } from "@/i18n/locales";
import mailClient from "@/i18n/messages/mail-client";
import { tFor } from "@/i18n/translate";
import { bodyUrl } from "./message-frame";

export type PrintHeader = { subject: string; from: string; to: string; date: number };

/**
 * Prints one email: its sanitized document in a hidden frame (no scripts), with the header lines
 * added as text. `onError` runs when the document cannot be loaded.
 */
export function printMessage(messageId: string, header: PrintHeader, onError: () => void, locale: Locale = "it"): void {
  const t = tFor(mailClient, locale);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:800px;height:1px;opacity:0;border:0;pointer-events:none";
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (!doc?.body || doc.body.dataset.immaginiBloccate === undefined) {
      frame.remove();
      return onError();
    }
    const head = doc.createElement("div");
    head.style.cssText = "border-bottom:1px solid #999;margin-bottom:16px;padding-bottom:8px;font:13px/1.5 sans-serif";
    const lines = [header.subject, t("print.from", { value: header.from }), t("print.to", { value: header.to }), formatMailDateFull(new Date(header.date), locale)];
    lines.forEach((text, i) => {
      const line = doc.createElement("div");
      line.textContent = text;
      if (i === 0) line.style.cssText = "font-size:17px;font-weight:600";
      head.appendChild(line);
    });
    doc.body.prepend(head);
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    // the print dialog blocks in some browsers and not in others: leave it time
    setTimeout(() => frame.remove(), 60_000);
  };
  frame.src = bodyUrl(messageId);
  document.body.appendChild(frame);
}
