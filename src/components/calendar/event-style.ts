import { Bell, CalendarClock, Flag, Truck, type LucideIcon } from "lucide-react";
import { isCategoryColor, type CategoryColor, type CategoryRef } from "@/domain/categories";
import type { EventKind } from "@/domain/calendar";

type Tone = CategoryColor | "none";
/** Colour of an event: the first category of its project; no project = neutral. */
export const toneOf = (categories: readonly Pick<CategoryRef, "color">[]): Tone => {
  const c = categories[0]?.color;
  return c && isCategoryColor(c) ? c : "none";
};

/** Event surface: category colour as a left bar and a light tint; no project = neutral. */
export const EVENT_TONE: Record<Tone, string> = {
  blu: "border-l-cat-blu bg-cat-blu/10 hover:bg-cat-blu/18 dark:bg-cat-blu/16 dark:hover:bg-cat-blu/24",
  viola: "border-l-cat-viola bg-cat-viola/10 hover:bg-cat-viola/18 dark:bg-cat-viola/16 dark:hover:bg-cat-viola/24",
  verde: "border-l-cat-verde bg-cat-verde/10 hover:bg-cat-verde/18 dark:bg-cat-verde/16 dark:hover:bg-cat-verde/24",
  arancio: "border-l-cat-arancio bg-cat-arancio/10 hover:bg-cat-arancio/18 dark:bg-cat-arancio/16 dark:hover:bg-cat-arancio/24",
  rosa: "border-l-cat-rosa bg-cat-rosa/10 hover:bg-cat-rosa/18 dark:bg-cat-rosa/16 dark:hover:bg-cat-rosa/24",
  ciano: "border-l-cat-ciano bg-cat-ciano/10 hover:bg-cat-ciano/18 dark:bg-cat-ciano/16 dark:hover:bg-cat-ciano/24",
  ambra: "border-l-cat-ambra bg-cat-ambra/10 hover:bg-cat-ambra/18 dark:bg-cat-ambra/16 dark:hover:bg-cat-ambra/24",
  grigio: "border-l-cat-grigio bg-cat-grigio/10 hover:bg-cat-grigio/18 dark:bg-cat-grigio/16 dark:hover:bg-cat-grigio/24",
  none: "border-l-muted-foreground/45 bg-muted hover:bg-accent dark:bg-muted/70",
};

/** Opaque blocks (week grid): card background, category bar, tint layered inside. */
export const EVENT_BAR: Record<Tone, string> = {
  blu: "border-l-cat-blu",
  viola: "border-l-cat-viola",
  verde: "border-l-cat-verde",
  arancio: "border-l-cat-arancio",
  rosa: "border-l-cat-rosa",
  ciano: "border-l-cat-ciano",
  ambra: "border-l-cat-ambra",
  grigio: "border-l-cat-grigio",
  none: "border-l-muted-foreground/45",
};
export const EVENT_TINT: Record<Tone, string> = {
  blu: "bg-cat-blu/12 group-hover:bg-cat-blu/20 dark:bg-cat-blu/18",
  viola: "bg-cat-viola/12 group-hover:bg-cat-viola/20 dark:bg-cat-viola/18",
  verde: "bg-cat-verde/12 group-hover:bg-cat-verde/20 dark:bg-cat-verde/18",
  arancio: "bg-cat-arancio/12 group-hover:bg-cat-arancio/20 dark:bg-cat-arancio/18",
  rosa: "bg-cat-rosa/12 group-hover:bg-cat-rosa/20 dark:bg-cat-rosa/18",
  ciano: "bg-cat-ciano/12 group-hover:bg-cat-ciano/20 dark:bg-cat-ciano/18",
  ambra: "bg-cat-ambra/12 group-hover:bg-cat-ambra/20 dark:bg-cat-ambra/18",
  grigio: "bg-cat-grigio/12 group-hover:bg-cat-grigio/20 dark:bg-cat-grigio/18",
  none: "bg-muted group-hover:bg-accent",
};

export const EVENT_DOT: Record<Tone, string> = {
  blu: "bg-cat-blu",
  viola: "bg-cat-viola",
  verde: "bg-cat-verde",
  arancio: "bg-cat-arancio",
  rosa: "bg-cat-rosa",
  ciano: "bg-cat-ciano",
  ambra: "bg-cat-ambra",
  grigio: "bg-cat-grigio",
  none: "bg-muted-foreground/60",
};

export const KIND_ICON: Record<EventKind, LucideIcon> = {
  consegna: Truck,
  appuntamento: CalendarClock,
  scadenza: Flag,
  promemoria: Bell,
};
