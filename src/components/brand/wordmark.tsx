import { WORDMARK_PATH, WORDMARK_VIEWBOX } from "./wordmark-path";

/** Brand name as written on the inkarma.it logo: also the accessible name of the wordmark. */
export const BRAND_NAME = "inkarma";

/**
 * The "inkarma" wordmark of the inkarma.it logo (DM Sans 550, outlined, so it needs no web font).
 * Takes the text colour; size it by height (`h-5 w-auto`): the width follows the 4.65:1 ratio.
 */
export function Wordmark({ className, decorative = false }: { className?: string; decorative?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={WORDMARK_VIEWBOX}
      fill="currentColor"
      className={className}
      data-slot="wordmark"
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": BRAND_NAME })}
    >
      <path d={WORDMARK_PATH} />
    </svg>
  );
}
