/** A catalog text with `<b>…</b>` marking bold words (one key per sentence, no concatenated fragments). */
export function Rich({ text }: { text: string }) {
  return text.split(/(<b>.*?<\/b>)/g).map((part, i) =>
    part.startsWith("<b>") ? (
      <strong key={i} className="font-medium text-foreground">
        {part.slice(3, -4)}
      </strong>
    ) : (
      part
    ),
  );
}
