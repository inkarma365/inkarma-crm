import { Bell, CalendarClock, Flag, Truck, type LucideIcon } from "lucide-react";
import type { Workspace } from "@/domain/catalog";
import type { EventKind } from "@/domain/calendar";

type Tone = Workspace | "none";
export const toneOf = (ws: Workspace | null): Tone => ws ?? "none";

/** Event surface: workspace colour as a left bar and a light tint; no workspace = neutral. */
export const EVENT_TONE: Record<Tone, string> = {
  web: "border-l-ws-web bg-ws-web/10 hover:bg-ws-web/18 dark:bg-ws-web/16 dark:hover:bg-ws-web/24",
  mkt: "border-l-ws-mkt bg-ws-mkt/10 hover:bg-ws-mkt/18 dark:bg-ws-mkt/16 dark:hover:bg-ws-mkt/24",
  none: "border-l-muted-foreground/45 bg-muted hover:bg-accent dark:bg-muted/70",
};

/** Opaque blocks (week grid): card background, workspace bar, tint layered inside. */
export const EVENT_BAR: Record<Tone, string> = {
  web: "border-l-ws-web",
  mkt: "border-l-ws-mkt",
  none: "border-l-muted-foreground/45",
};
export const EVENT_TINT: Record<Tone, string> = {
  web: "bg-ws-web/12 group-hover:bg-ws-web/20 dark:bg-ws-web/18",
  mkt: "bg-ws-mkt/12 group-hover:bg-ws-mkt/20 dark:bg-ws-mkt/18",
  none: "bg-muted group-hover:bg-accent",
};

export const EVENT_DOT: Record<Tone, string> = {
  web: "bg-ws-web",
  mkt: "bg-ws-mkt",
  none: "bg-muted-foreground/60",
};

export const KIND_ICON: Record<EventKind, LucideIcon> = {
  consegna: Truck,
  appuntamento: CalendarClock,
  scadenza: Flag,
  promemoria: Bell,
};
