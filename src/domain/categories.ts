/**
 * Project categories (macro: Siti web, Marketing, AI, Automazione…) and services (specific: E-commerce,
 * SEO…): pure types, colour palette and label helpers. The rows live in `project_category` /
 * `project_service` (server/categories.ts), editable in Impostazioni › Categorie.
 */

/** Palette keys stored in `project_category.color`; the CSS tokens are `--cat-<key>` in globals.css. */
export const CATEGORY_COLORS = ["blu", "viola", "verde", "arancio", "rosa", "ciano", "ambra", "grigio"] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

/** Italian names of the palette keys (swatch tooltips and screen readers). */
export const CATEGORY_COLOR_LABELS: Record<CategoryColor, string> = {
  blu: "Blu",
  viola: "Viola",
  verde: "Verde",
  arancio: "Arancio",
  rosa: "Rosa",
  ciano: "Ciano",
  ambra: "Ambra",
  grigio: "Grigio",
};

export function isCategoryColor(v: unknown): v is CategoryColor {
  return typeof v === "string" && (CATEGORY_COLORS as readonly string[]).includes(v);
}

/** Color of the first free palette slot after `used` (cycles when all are taken). */
export function nextCategoryColor(used: readonly string[]): CategoryColor {
  return CATEGORY_COLORS.find((c) => !used.includes(c)) ?? CATEGORY_COLORS[used.length % CATEGORY_COLORS.length];
}

/** Static Tailwind classes of one palette colour (never built dynamically, so the scanner finds them). */
export type CategoryColorClasses = {
  /** Small round dot: `bg-cat-blu`. */
  dot: string;
  /** Text in the colour. */
  text: string;
  /** Left edge of a card / row. */
  edge: string;
  /** Tinted background (a chip or an event). */
  soft: string;
  /** Selected toggle chip: border, tint and ring. */
  selected: string;
};

const CLASSES: Record<CategoryColor, CategoryColorClasses> = {
  blu: {
    dot: "bg-cat-blu",
    text: "text-cat-blu",
    edge: "border-l-cat-blu",
    soft: "bg-cat-blu/12 dark:bg-cat-blu/18",
    selected: "border-cat-blu bg-cat-blu/10 text-foreground ring-1 ring-cat-blu",
  },
  viola: {
    dot: "bg-cat-viola",
    text: "text-cat-viola",
    edge: "border-l-cat-viola",
    soft: "bg-cat-viola/12 dark:bg-cat-viola/18",
    selected: "border-cat-viola bg-cat-viola/10 text-foreground ring-1 ring-cat-viola",
  },
  verde: {
    dot: "bg-cat-verde",
    text: "text-cat-verde",
    edge: "border-l-cat-verde",
    soft: "bg-cat-verde/12 dark:bg-cat-verde/18",
    selected: "border-cat-verde bg-cat-verde/10 text-foreground ring-1 ring-cat-verde",
  },
  arancio: {
    dot: "bg-cat-arancio",
    text: "text-cat-arancio",
    edge: "border-l-cat-arancio",
    soft: "bg-cat-arancio/12 dark:bg-cat-arancio/18",
    selected: "border-cat-arancio bg-cat-arancio/10 text-foreground ring-1 ring-cat-arancio",
  },
  rosa: {
    dot: "bg-cat-rosa",
    text: "text-cat-rosa",
    edge: "border-l-cat-rosa",
    soft: "bg-cat-rosa/12 dark:bg-cat-rosa/18",
    selected: "border-cat-rosa bg-cat-rosa/10 text-foreground ring-1 ring-cat-rosa",
  },
  ciano: {
    dot: "bg-cat-ciano",
    text: "text-cat-ciano",
    edge: "border-l-cat-ciano",
    soft: "bg-cat-ciano/12 dark:bg-cat-ciano/18",
    selected: "border-cat-ciano bg-cat-ciano/10 text-foreground ring-1 ring-cat-ciano",
  },
  ambra: {
    dot: "bg-cat-ambra",
    text: "text-cat-ambra",
    edge: "border-l-cat-ambra",
    soft: "bg-cat-ambra/12 dark:bg-cat-ambra/18",
    selected: "border-cat-ambra bg-cat-ambra/10 text-foreground ring-1 ring-cat-ambra",
  },
  grigio: {
    dot: "bg-cat-grigio",
    text: "text-cat-grigio",
    edge: "border-l-cat-grigio",
    soft: "bg-cat-grigio/12 dark:bg-cat-grigio/18",
    selected: "border-cat-grigio bg-cat-grigio/10 text-foreground ring-1 ring-cat-grigio",
  },
};

/** The classes of a colour key; an unknown key (or none) falls back to grey. */
export function categoryColorClass(key: string | null | undefined): CategoryColorClasses {
  return key && isCategoryColor(key) ? CLASSES[key] : CLASSES.grigio;
}

/** What the UI needs to show a category. */
export type CategoryRef = { id: string; label: string; color: string };
/** A service and the category it belongs to. */
export type ServiceRef = { id: string; categoryId: string; label: string };

export const CATEGORY_LABEL_MAX = 40;
export const SERVICE_LABEL_MAX = 60;

/** "Siti web, Marketing" (empty list → ""). */
export function categoriesText(cats: readonly { label: string }[]): string {
  return cats.map((c) => c.label).join(", ");
}

/** Chips to show: at most `max` items, the rest as a count ("+2"). */
export function chipsWithOverflow<T>(items: readonly T[], max = 2): { shown: T[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) };
}

/** Slug of a label: lower case, accents dropped, `_` between words (`Siti web` → `siti_web`). Empty when nothing is left. */
export function slugify(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

/** `slugify(label)` made unique among `taken` (`ai`, `ai_2`, `ai_3`…); `fallback` when the label has no letters. */
export function uniqueSlug(label: string, taken: ReadonlySet<string>, fallback = "voce"): string {
  const base = slugify(label) || fallback;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}_${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
