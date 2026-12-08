import { Fragment, useMemo } from "react";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-kb-documents";
import { parseMarkdown, type Inline } from "./markdown";

function Spans({ content }: { content: Inline[] }) {
  return content.map((s, i) => (
    <Fragment key={i}>
      {s.type === "bold" ? (
        <strong>{s.text}</strong>
      ) : s.type === "italic" ? (
        <em>{s.text}</em>
      ) : s.type === "code" ? (
        <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{s.text}</code>
      ) : (
        s.text
      )}
    </Fragment>
  ));
}

const HEADING_CLASS = {
  1: "text-lg font-semibold",
  2: "text-base font-semibold",
  3: "text-sm font-semibold",
  4: "text-sm font-medium",
} as const;

/** The structure of a markdown text, drawn with React elements (no HTML is ever injected). */
export function MarkdownPreview({ source }: { source: string }) {
  const t = useT(messages);
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  if (!blocks.length) return <p className="text-sm text-muted-foreground">{t("markdownEmpty")}</p>;
  return (
    <div className="space-y-3 text-sm leading-relaxed break-words">
      {blocks.map((b, i) => {
        if (b.type === "heading") {
          // under the page's h1 and the card's h2
          const Tag = (["h3", "h4", "h5", "h6"] as const)[b.level - 1];
          return (
            <Tag key={i} className={HEADING_CLASS[b.level]}>
              <Spans content={b.content} />
            </Tag>
          );
        }
        if (b.type === "paragraph") {
          return (
            <p key={i}>
              <Spans content={b.content} />
            </p>
          );
        }
        if (b.type === "code") {
          return (
            <pre key={i} tabIndex={0} className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
              {b.text}
            </pre>
          );
        }
        const List = b.ordered ? "ol" : "ul";
        return (
          <List key={i} className={b.ordered ? "list-decimal space-y-1 pl-5" : "list-disc space-y-1 pl-5"}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Spans content={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
