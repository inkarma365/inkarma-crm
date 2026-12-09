"use client";

import { useT } from "@/i18n/client";
import mailClient from "@/i18n/messages/mail-client";
import { linkify, splitQuoted } from "./format";

function Linked({ text }: { text: string }) {
  return linkify(text).map((piece, i) =>
    piece.href ? (
      <a key={i} href={piece.href} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2">
        {piece.text}
      </a>
    ) : (
      <span key={i}>{piece.text}</span>
    ),
  );
}

/** A plain-text email as a letter: Literata, short measure, quoted parts folded. */
export function PlainText({ text }: { text: string }) {
  const t = useT(mailClient);
  const blocks = splitQuoted(text);
  if (!blocks.length) return <p className="text-sm text-muted-foreground">{t("plain.noText")}</p>;
  return (
    <div className="font-letter max-w-[68ch] space-y-3 text-base leading-[1.65] break-words">
      {blocks.map((block, i) =>
        block.quoted ? (
          <details key={i} className="text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded font-sans text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t("plain.quoted")}
            </summary>
            <div className="mt-2 border-l-2 pl-3 text-sm whitespace-pre-wrap">
              <Linked text={block.text} />
            </div>
          </details>
        ) : (
          <div key={i} className="whitespace-pre-wrap">
            <Linked text={block.text} />
          </div>
        ),
      )}
    </div>
  );
}
