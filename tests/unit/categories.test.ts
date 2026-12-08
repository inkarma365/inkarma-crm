import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { projectInput } from "../helpers/project";
import { user } from "@/db/schema";
import {
  CATEGORY_COLORS,
  categoriesText,
  categoryColorClass,
  chipsWithOverflow,
  isCategoryColor,
  nextCategoryColor,
  slugify,
  uniqueSlug,
} from "@/domain/categories";
import { CONDITIONS_DEFAULT, mergeLegacyConditions } from "@/domain/default-conditions";
import {
  archiveCategory,
  archiveService,
  CATEGORY_DUPLICATE,
  CATEGORY_LAST,
  catalogLabels,
  COLOR_INVALID,
  createCategory,
  createService,
  currentSelection,
  listCategories,
  loadJobCatalog,
  loadJobCatalogs,
  moveCategory,
  moveService,
  renameService,
  restoreCategory,
  restoreService,
  SERVICE_DUPLICATE,
  updateCategory,
  validateSelection,
} from "@/server/categories";
import { createCustomer } from "@/server/customers";
import { categoryCounts, listJobs, parseIdList, statusCounts } from "@/server/job-list";
import { createJob, intakeInput, updateJobDetails } from "@/server/jobs";

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "a@x.it", role: "user" }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "333 1234567" });
  const { deps } = testDeps();
  const mk = (o: Parameters<typeof projectInput>[1] = {}) => createJob(db, intakeInput.parse(projectInput(c.id, o)), "u1", deps).job;
  return { db, deps, c, mk };
}
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("palette (domain)", () => {
  it("knows its keys, falls back to grey and cycles when all are taken", () => {
    expect(CATEGORY_COLORS).toHaveLength(8);
    expect(isCategoryColor("blu")).toBe(true);
    expect(isCategoryColor("nero")).toBe(false);
    expect(categoryColorClass("blu").dot).toContain("cat-blu");
    expect(categoryColorClass("nope")).toBe(categoryColorClass("grigio"));
    expect(categoryColorClass(null)).toBe(categoryColorClass("grigio"));
    expect(nextCategoryColor(["blu", "viola"])).toBe("verde");
    expect(nextCategoryColor([...CATEGORY_COLORS])).toBe(CATEGORY_COLORS[0]);
  });
  it("slugs, labels and overflow chips", () => {
    expect(slugify("Siti web")).toBe("siti_web");
    expect(slugify("Città & Più!")).toBe("citta_piu");
    expect(uniqueSlug("AI", new Set(["ai", "ai_2"]))).toBe("ai_3");
    expect(uniqueSlug("???", new Set(), "categoria")).toBe("categoria");
    expect(categoriesText([{ label: "A" }, { label: "B" }])).toBe("A, B");
    expect(categoriesText([])).toBe("");
    expect(chipsWithOverflow([1, 2, 3, 4])).toEqual({ shown: [1, 2], more: 2 });
    expect(chipsWithOverflow([1])).toEqual({ shown: [1], more: 0 });
  });
});

describe("categories service", () => {
  it("lists the seeded catalog with counts and services", () => {
    const { db, mk } = setup();
    mk({ categoryIds: ["siti_web", "marketing"], serviceIds: ["sito_vetrina", "seo"] });
    mk({ categoryIds: ["marketing"], serviceIds: [] });
    const list = listCategories(db);
    expect(list.map((c) => [c.id, c.jobCount])).toEqual([["siti_web", 1], ["marketing", 2], ["ai", 0], ["automazione", 0]]);
    expect(list[0].services.map((s) => [s.id, s.jobCount]).slice(0, 2)).toEqual([["sito_vetrina", 1], ["ecommerce", 0]]);
    expect(catalogLabels(db).category("ai")).toBe("AI");
    expect(catalogLabels(db).service("seo")).toBe("SEO");
    expect(catalogLabels(db).service("gone")).toBe("gone");
  });

  it("creates with a slug id, the next free colour and the last position; refuses duplicates and bad input", () => {
    const { db } = setup();
    const c = createCategory(db, { label: "  Video  " });
    expect(c).toEqual({ id: "video", label: "Video", color: "rosa" });
    expect(createCategory(db, { label: "Video 2", color: "ciano" }).color).toBe("ciano");
    expect(ids(listCategories(db)).slice(-2)).toEqual(["video", "video_2"]);
    expect(() => createCategory(db, { label: "video" })).toThrow(CATEGORY_DUPLICATE);
    expect(() => createCategory(db, { label: "X", color: "nero" })).toThrow(COLOR_INVALID);
    expect(() => createCategory(db, { label: "   " })).toThrow("Scrivi il nome della categoria");
    expect(() => createCategory(db, { label: "x".repeat(41) })).toThrow(/al massimo 40/);
  });

  it("rename and recolor keep the id; a duplicate name is refused", () => {
    const { db, mk } = setup();
    const j = mk();
    updateCategory(db, "siti_web", { label: "Web", color: "ambra" });
    const web = listCategories(db).find((c) => c.id === "siti_web")!;
    expect(web).toMatchObject({ label: "Web", color: "ambra", jobCount: 1 });
    expect(loadJobCatalog(db, j.id).categories).toEqual([{ id: "siti_web", label: "Web", color: "ambra" }]);
    expect(() => updateCategory(db, "siti_web", { label: "marketing" })).toThrow(CATEGORY_DUPLICATE);
    expect(() => updateCategory(db, "siti_web", { color: "x" })).toThrow(COLOR_INVALID);
    expect(() => updateCategory(db, "nope", { label: "A" })).toThrow("Categoria non trovata");
  });

  it("reorders categories and services; the ends do nothing", () => {
    const { db } = setup();
    moveCategory(db, "marketing", "up");
    expect(ids(listCategories(db))).toEqual(["marketing", "siti_web", "ai", "automazione"]);
    moveCategory(db, "marketing", "up");
    moveCategory(db, "automazione", "down");
    expect(ids(listCategories(db))).toEqual(["marketing", "siti_web", "ai", "automazione"]);
    moveService(db, "ecommerce", "up");
    expect(ids(listCategories(db)[1].services).slice(0, 2)).toEqual(["ecommerce", "sito_vetrina"]);
  });

  it("cannot archive the last active category; archived ones are hidden but restorable", () => {
    const { db } = setup();
    archiveCategory(db, "ai");
    archiveCategory(db, "automazione");
    archiveCategory(db, "marketing");
    expect(() => archiveCategory(db, "siti_web")).toThrow(CATEGORY_LAST);
    expect(ids(listCategories(db))).toEqual(["siti_web"]);
    expect(ids(listCategories(db, { includeArchived: true }))).toEqual(["siti_web", "marketing", "ai", "automazione"]);
    expect(listCategories(db, { includeArchived: true })[1].archived).toBe(true);
    restoreCategory(db, "marketing");
    expect(ids(listCategories(db))).toEqual(["siti_web", "marketing"]);
  });

  it("services: create under a category, rename, archive, restore, duplicates per category", () => {
    const { db } = setup();
    const s = createService(db, { categoryId: "ai", label: "Chatbot" });
    expect(s).toEqual({ id: "chatbot", categoryId: "ai", label: "Chatbot" });
    // the same name is fine in another category, not in the same one
    expect(createService(db, { categoryId: "automazione", label: "Chatbot" }).id).toBe("chatbot_2");
    expect(() => createService(db, { categoryId: "ai", label: "chatbot" })).toThrow(SERVICE_DUPLICATE);
    expect(() => createService(db, { categoryId: "nope", label: "X" })).toThrow("Categoria non trovata");
    renameService(db, "chatbot", "Assistente AI");
    expect(listCategories(db).find((c) => c.id === "ai")!.services[0].label).toBe("Assistente AI");
    archiveService(db, "chatbot");
    expect(listCategories(db).find((c) => c.id === "ai")!.services).toEqual([]);
    expect(listCategories(db, { includeArchived: true }).find((c) => c.id === "ai")!.services[0].archived).toBe(true);
    restoreService(db, "chatbot");
    expect(listCategories(db).find((c) => c.id === "ai")!.services).toHaveLength(1);
    expect(() => archiveService(db, "nope")).toThrow("Servizio non trovato");
  });
});

describe("validateSelection", () => {
  it("normalizes (no duplicates) and checks existence, category match and archived state", () => {
    const { db } = setup();
    expect(validateSelection(db, { categoryIds: ["siti_web", "siti_web"], serviceIds: ["ecommerce", "ecommerce"] })).toEqual({
      categoryIds: ["siti_web"],
      serviceIds: ["ecommerce"],
    });
    expect(() => validateSelection(db, { categoryIds: [] })).toThrow("Scegli almeno una categoria");
    expect(() => validateSelection(db, { categoryIds: ["x"] })).toThrow("Categoria non valida");
    expect(() => validateSelection(db, { categoryIds: ["siti_web"], serviceIds: ["seo"] })).toThrow("Il servizio non appartiene alle categorie scelte");
    expect(() => validateSelection(db, { categoryIds: ["siti_web"], serviceIds: ["x"] })).toThrow("Servizio non valido");
  });

  it("an archived category or service cannot be newly assigned, but stays on a project that has it", () => {
    const { db, deps, mk } = setup();
    const j = mk({ categoryIds: ["marketing", "ai"], serviceIds: ["seo"] });
    archiveCategory(db, "ai");
    archiveService(db, "seo");
    expect(() => mk({ categoryIds: ["ai"], serviceIds: [] })).toThrow("Questa categoria è archiviata");
    expect(() => mk({ categoryIds: ["marketing"], serviceIds: ["seo"] })).toThrow("Questo servizio è archiviato");
    // editing something else keeps the archived ones
    updateJobDetails(db, j.id, { title: "Nuovo titolo" }, "u1", deps);
    expect(currentSelection(db, j.id).categoryIds.sort()).toEqual(["ai", "marketing"]);
    expect(currentSelection(db, j.id).serviceIds).toEqual(["seo"]);
    // adding a category keeps the archived ones the project already has; adding an archived one is refused
    updateJobDetails(db, j.id, { categoryIds: ["marketing", "ai", "siti_web"] }, "u1", deps);
    expect(currentSelection(db, j.id).categoryIds.sort()).toEqual(["ai", "marketing", "siti_web"]);
    archiveCategory(db, "automazione");
    expect(() => updateJobDetails(db, j.id, { categoryIds: ["marketing", "automazione"] }, "u1", deps)).toThrow("Questa categoria è archiviata");
  });

  it("the catalog of several projects loads in one go, in category order", () => {
    const { db, mk } = setup();
    const a = mk({ categoryIds: ["marketing", "siti_web"], serviceIds: ["seo"] });
    const b = mk();
    const m = loadJobCatalogs(db, [a.id, b.id, "nope"]);
    expect(m.get(a.id)!.categories.map((c) => c.id)).toEqual(["siti_web", "marketing"]);
    expect(m.get(a.id)!.services.map((s) => s.id)).toEqual(["seo"]);
    expect(m.get(b.id)!.categories.map((c) => c.id)).toEqual(["siti_web"]);
    expect(m.get("nope")).toEqual({ categories: [], services: [] });
    expect(loadJobCatalogs(db, []).size).toBe(0);
  });
});

describe("multi-category project list", () => {
  function seed() {
    const s = setup();
    const web = s.mk({ title: "Sito" });
    const mkt = s.mk({ title: "Campagna", categoryIds: ["marketing"], serviceIds: ["seo"] });
    const both = s.mk({ title: "Sito e SEO", categoryIds: ["siti_web", "marketing"], serviceIds: ["ecommerce", "seo"] });
    const ai = s.mk({ title: "Chatbot", categoryIds: ["ai"], serviceIds: [] });
    return { ...s, web, mkt, both, ai };
  }

  it("no filter lists everything; a project appears once even with several categories", () => {
    const { db } = seed();
    const rows = listJobs(db, {});
    expect(rows).toHaveLength(4);
    const both = rows.find((r) => r.title === "Sito e SEO")!;
    expect(both.categories.map((c) => c.id)).toEqual(["siti_web", "marketing"]);
    expect(both.services.map((x) => x.id).sort()).toEqual(["ecommerce", "seo"]);
  });

  it("several categories are OR; one category includes the multi-category projects", () => {
    const { db } = seed();
    const titles = (f: Parameters<typeof listJobs>[1]) => listJobs(db, f).map((r) => r.title).sort();
    expect(titles({ categoryIds: ["siti_web"] })).toEqual(["Sito", "Sito e SEO"]);
    expect(titles({ categoryIds: ["marketing"] })).toEqual(["Campagna", "Sito e SEO"]);
    expect(titles({ categoryIds: ["siti_web", "marketing"] })).toEqual(["Campagna", "Sito", "Sito e SEO"]);
    expect(titles({ categoryIds: ["automazione"] })).toEqual([]);
  });

  it("services filter (OR) and combine with categories (AND between the two filters)", () => {
    const { db } = seed();
    const titles = (f: Parameters<typeof listJobs>[1]) => listJobs(db, f).map((r) => r.title).sort();
    expect(titles({ serviceIds: ["seo"] })).toEqual(["Campagna", "Sito e SEO"]);
    expect(titles({ serviceIds: ["seo", "sito_vetrina"] })).toEqual(["Campagna", "Sito", "Sito e SEO"]);
    expect(titles({ categoryIds: ["siti_web"], serviceIds: ["seo"] })).toEqual(["Sito e SEO"]);
  });

  it("counts: per category a project counts in each of its categories; status counts count it once", () => {
    const { db } = seed();
    expect(categoryCounts(db, {})).toEqual({ siti_web: 2, marketing: 2, ai: 1 });
    expect(categoryCounts(db, { q: "chatbot" })).toEqual({ ai: 1 });
    expect(statusCounts(db, { categoryIds: ["siti_web", "marketing"] }).brief).toBe(3);
  });

  it("parseIdList keeps known ids once and returns undefined when nothing is left", () => {
    expect(parseIdList(["a", "b", "a", "zz", 3], ["a", "b"])).toEqual(["a", "b"]);
    expect(parseIdList("b", ["a", "b"])).toEqual(["b"]);
    expect(parseIdList("zz", ["a"])).toBeUndefined();
    expect(parseIdList(undefined, ["a"])).toBeUndefined();
  });
});

describe("single conditions text", () => {
  it("merges the legacy web and marketing texts", () => {
    expect(mergeLegacyConditions(undefined, undefined)).toBeNull();
    expect(mergeLegacyConditions("Web", undefined)).toBe("Web");
    expect(mergeLegacyConditions("Web", "")).toBe("Web");
    expect(mergeLegacyConditions("Web", "  Web ")).toBe("Web");
    expect(mergeLegacyConditions("Web\n", "Mkt")).toBe("Web\n\nMarketing\n\nMkt");
    // only the marketing text was edited: the default stands in for the web one
    expect(mergeLegacyConditions(undefined, "Mkt")).toBe(`${CONDITIONS_DEFAULT.trimEnd()}\n\nMarketing\n\nMkt`);
  });
});

describe("Croatian catalog names", () => {
  it("team lists use label_hr when asked for hr, Italian otherwise", () => {
    const { db, mk } = setup();
    const j = mk();
    const it_ = listCategories(db);
    const hr = listCategories(db, { locale: "hr" });
    expect(hr.map((c) => c.id)).toEqual(it_.map((c) => c.id));
    expect(hr.map((c) => c.label)).not.toEqual(it_.map((c) => c.label));

    const names = (locale?: "it" | "hr") => loadJobCatalog(db, j.id, locale).categories.map((c) => c.label);
    expect(names()).toEqual(names("it"));
    expect(names("hr")).toEqual(loadJobCatalog(db, j.id).categories.map((c) => hr.find((x) => x.id === c.id)!.label));
    expect(listJobs(db, { locale: "hr" })[0].categories.map((c) => c.label)).toEqual(names("hr"));
  });
});
