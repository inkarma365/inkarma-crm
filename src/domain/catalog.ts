/**
 * Legacy catalog. Projects used to be split in two work lines (`web`, `mkt`) with a specific type each;
 * both are now categories and services (domain/categories.ts, server/categories.ts). What stays here is
 * what old data and old links still need: the workspace → category mapping (redirects of `/w/web`,
 * `/w/mkt`), the code prefixes already issued, and the old type labels for history / legacy display.
 */
export type Workspace = "web" | "mkt";

/** The old work lines: label and the project-code prefix they issued (existing codes are never rewritten). */
export const WORKSPACES: Record<Workspace, { label: string; prefix: string; categoryId: string }> = {
  web: { label: "Siti ed e-commerce", prefix: "WEB", categoryId: "siti_web" },
  mkt: { label: "Marketing e grafica", prefix: "MKT", categoryId: "marketing" },
};

/** Prefix of the codes of new projects: `PRJ-2026-0001`. */
export const JOB_CODE_PREFIX = "PRJ";

/** Route-param guard: own keys only (`"constructor" in WORKSPACES` is true). */
export function isWorkspace(v: string): v is Workspace {
  return Object.hasOwn(WORKSPACES, v);
}

export type ProjectType = { key: string; label: string };

/** The old project types (`job.category`), now seeded as services with the same ids. `altro` is gone. */
export const LEGACY_PROJECT_TYPES: ProjectType[] = [
  { key: "sito_vetrina", label: "Sito vetrina" },
  { key: "ecommerce", label: "E-commerce" },
  { key: "landing", label: "Landing page" },
  { key: "restyling", label: "Restyling sito" },
  { key: "webapp", label: "Web app / gestionale" },
  { key: "manutenzione", label: "Manutenzione e assistenza" },
  { key: "seo", label: "SEO" },
  { key: "social", label: "Social media" },
  { key: "adv", label: "Campagne ADV" },
  { key: "branding", label: "Logo e brand identity" },
  { key: "grafica", label: "Grafica e stampa" },
  { key: "contenuti", label: "Testi e contenuti" },
  { key: "altro", label: "Altro" },
];

/** Label of an old project type; an unknown key (or an empty one) gives the key itself. */
export function legacyTypeLabel(key: string): string {
  return LEGACY_PROJECT_TYPES.find((t) => t.key === key)?.label ?? key;
}
