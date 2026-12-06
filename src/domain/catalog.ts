export type Workspace = "web" | "mkt";

/** Work lines of the agency: label, project-code prefix. */
export const WORKSPACES: Record<Workspace, { label: string; prefix: string }> = {
  web: { label: "Siti ed e-commerce", prefix: "WEB" },
  mkt: { label: "Marketing e grafica", prefix: "MKT" },
};

/** Route-param guard: own keys only (`"constructor" in WORKSPACES` is true). */
export function isWorkspace(v: string): v is Workspace {
  return Object.hasOwn(WORKSPACES, v);
}

export type ProjectType = { key: string; label: string };

/** Project types per work line; stored in `job.category`, required when a project is created. */
export const PROJECT_TYPES: Record<Workspace, ProjectType[]> = {
  web: [
    { key: "sito_vetrina", label: "Sito vetrina" },
    { key: "ecommerce", label: "E-commerce" },
    { key: "landing", label: "Landing page" },
    { key: "restyling", label: "Restyling sito" },
    { key: "webapp", label: "Web app / gestionale" },
    { key: "manutenzione", label: "Manutenzione e assistenza" },
    { key: "altro", label: "Altro" },
  ],
  mkt: [
    { key: "seo", label: "SEO" },
    { key: "social", label: "Social media" },
    { key: "adv", label: "Campagne ADV" },
    { key: "branding", label: "Logo e brand identity" },
    { key: "grafica", label: "Grafica e stampa" },
    { key: "contenuti", label: "Testi e contenuti" },
    { key: "altro", label: "Altro" },
  ],
};

/** True when `key` is a project type of the work line `ws` (own keys only). */
export function isProjectType(ws: Workspace, key: string): boolean {
  return PROJECT_TYPES[ws].some((t) => t.key === key);
}

/** Label of a project type; an unknown key (or an empty one) gives the key itself. */
export function projectTypeLabel(ws: Workspace, key: string): string {
  return PROJECT_TYPES[ws].find((t) => t.key === key)?.label ?? key;
}
