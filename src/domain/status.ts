export const STATUSES = [
  { key: "brief", label: "Brief ricevuto" },
  { key: "analisi", label: "In analisi" },
  { key: "proposta_inviata", label: "Proposta inviata" },
  { key: "approvato", label: "Approvato" },
  { key: "rifiutato", label: "Rifiutato" },
  { key: "in_sviluppo", label: "In sviluppo" },
  { key: "in_revisione", label: "In revisione" },
  { key: "online", label: "Online / consegnato" },
  { key: "chiuso", label: "Chiuso" },
  { key: "annullato", label: "Annullato" },
] as const;

export type Status = (typeof STATUSES)[number]["key"];

export const STATUS_LABELS = Object.fromEntries(
  STATUSES.map((s) => [s.key, s.label]),
) as Record<Status, string>;

const NEXT: Record<Status, Status | null> = {
  brief: "analisi",
  analisi: "proposta_inviata",
  proposta_inviata: "approvato",
  approvato: "in_sviluppo",
  rifiutato: "chiuso",
  in_sviluppo: "in_revisione",
  in_revisione: "online",
  online: "chiuso",
  chiuso: null,
  annullato: null,
};

/** Suggested next status in the normal flow, or null when terminal. */
export function suggestedNext(s: Status): Status | null {
  return NEXT[s];
}

export function isTerminal(s: Status): boolean {
  return s === "chiuso" || s === "annullato";
}

/** The six public phases shown as a progress bar on the customer page. */
export const PROJECT_PHASES = [
  { key: "brief", label: "Brief" },
  { key: "analisi", label: "Analisi" },
  { key: "proposta_inviata", label: "Proposta" },
  { key: "in_sviluppo", label: "Sviluppo" },
  { key: "in_revisione", label: "Revisione" },
  { key: "online", label: "Online" },
] as const;

export type ProjectPhase = (typeof PROJECT_PHASES)[number]["key"];

/**
 * Index (0-5) in {@link PROJECT_PHASES} of the last phase reached by a project in `status`:
 * `approvato` counts as the proposal phase done (the next one is `in_sviluppo`); `chiuso` is the
 * last phase; `rifiutato` and `annullato` are off the path (-1).
 */
export function phaseIndex(status: Status): number {
  switch (status) {
    case "brief":
      return 0;
    case "analisi":
      return 1;
    case "proposta_inviata":
    case "approvato":
      return 2;
    case "in_sviluppo":
      return 3;
    case "in_revisione":
      return 4;
    case "online":
    case "chiuso":
      return 5;
    default:
      return -1;
  }
}
