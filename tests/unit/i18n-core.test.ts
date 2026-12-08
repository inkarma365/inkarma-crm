import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMessages, plural } from "@/i18n/define";
import { tFor } from "@/i18n/translate";
import { localeFromAcceptLanguage, isCustomerPath } from "@/i18n/locales";
import { makeFormat } from "@/i18n/format";
import { formatDate, formatTime, formatWhen, formatDateTime, formatEuro } from "@/lib/format";
import { ref, renderRef } from "@/i18n/ref";
import { vmsg, localizeZodIssue } from "@/i18n/zod";
const ns = defineMessages("test", { hello: "Ciao {name}", empty: "Riserva", count: plural({ one: "{count} elemento", other: "{count} elementi" }) }, { hello: "Bok {name}", empty: "", count: plural({ one: "{count} stavka", few: "{count} stavke", other: "{count} stavki" }) });
describe("i18n core", () => {
  it("interpolates, falls back and renders references", () => { const t = tFor(ns, "hr"); expect(t("hello", { name: "Ana" })).toBe("Bok Ana"); expect(t("empty")).toBe("Riserva"); expect(renderRef(ref(ns, "hello", { name: "Ana" }), "hr")).toBe("Bok Ana"); });
  it("selects plural categories", () => { const t = tFor(ns, "hr"); for (const [n, ending] of [[1,"stavka"],[2,"stavke"],[5,"stavki"],[11,"stavki"],[21,"stavka"],[22,"stavke"],[25,"stavki"],[1.5,"stavki"]] as const) expect(t.plural("count", n)).toContain(ending); expect(tFor(ns, "it").plural("count", 1)).toBe("1 elemento"); expect(tFor(ns, "it").plural("count", 2)).toBe("2 elementi"); });
  it("recognizes customer paths", () => { for (const p of ["/s/a", "/firma/a", "/t/a", "/tickets", "/tickets/a", "/preventivo-a", "/preventivo/a", "/api/t/a", "/api/preventivo/a", "/health"]) expect(isCustomerPath(p)).toBe(true); for (const p of ["/login", "/~offline", "/manifest.webmanifest", "/tickets-extra"]) expect(isCustomerPath(p)).toBe(false); });
  it("negotiates locale", () => { expect(localeFromAcceptLanguage("it;q=0.2, hr-HR;q=0.9")).toBe("hr"); expect(localeFromAcceptLanguage("hr;q=0, en")).toBe("it"); });
  it("matches Italian formatting", () => { const f = makeFormat("it"); const d = "2026-12-08T09:00:00Z"; expect([f.date(d), f.time(d), f.when(d), f.dateTime(d), f.euro(125050)]).toEqual([formatDate(d), formatTime(d), formatWhen(d), formatDateTime(d), formatEuro(125050)]); expect(makeFormat("hr").when(d)).toBe("8. 12. 2026. u 10:00"); expect(f.bytes(123456)).toBe("121 KB"); expect(f.bytes(1023.96 * 1024)).toBe("1 MB"); expect(f.bytes(-1)).toBe("—"); });
  it("localizes custom and built-in issues", () => { const custom = z.string().min(3, vmsg(ns, "hello", { name: "Ana" })).safeParse(""); if (custom.success) throw Error("expected failure"); expect(localizeZodIssue(custom.error.issues[0], "hr")).toBe("Bok Ana"); const builtin = z.string().min(3).safeParse(""); if (builtin.success) throw Error("expected failure"); expect(localizeZodIssue(builtin.error.issues[0], "hr")).toBe("Premalo: očekivano da tekst ima >=3 znakova"); const invalid = z.string().safeParse(5); if (invalid.success) throw Error("expected failure"); expect(localizeZodIssue(invalid.error.issues[0], "hr")).toBe("Neispravan unos: očekuje se tekst"); const customText = z.string().min(3, "Almeno 3 lettere").safeParse(""); if (customText.success) throw Error("expected failure"); expect(localizeZodIssue(customText.error.issues[0], "hr")).toBe("Almeno 3 lettere"); });
});
// @ts-expect-error unknown text key
tFor(ns, "it")("missing");
// @ts-expect-error missing translation
defineMessages("bad", { a: "A", b: "B" }, { a: "A" });

// @ts-expect-error extra translation key
defineMessages("bad", { a: "A" }, { a: "A", b: "B" });
// @ts-expect-error nested extra translation key
defineMessages("bad", { nested: { a: "A" } }, { nested: { a: "A", b: "B" } });
// @ts-expect-error Croatian plural requires few
defineMessages("bad", { count: plural({ one: "one", other: "other" }) }, { count: plural({ one: "one", other: "other" }) });

it("resolves user, cookie, header and customer page in order", async () => {
  const { vi } = await import("vitest");
  let cookie: string | undefined = "hr";
  let language = "it";
  let path = "/login";
  vi.doMock("next/headers", () => ({ cookies: async () => ({ get: () => cookie ? { value: cookie } : undefined }), headers: async () => ({ get: (name: string) => name === "x-crm-path" ? path : language }) }));
  let sessionUser: { locale: string } | null = { locale: "it" };
  vi.doMock("@/lib/session", () => ({ getSessionUser: async () => sessionUser }));
  vi.resetModules();
  const server = await import("@/i18n/server");
  expect(await server.getLocale()).toBe("it");
  sessionUser = null;
  expect(await server.getLocale()).toBe("hr");
  cookie = undefined; language = "hr";
  expect(await server.getLocale()).toBe("hr");
  language = "en";
  expect(await server.getLocale()).toBe("it");
  cookie = "hr"; path = "/tickets/abc";
  expect(await server.getUiLocale()).toBe("it");
  path = "/login";
  expect(await server.getUiLocale()).toBe("hr");
  vi.doUnmock("next/headers");
});

it("persists only when requested and secures HTTPS cookies", async () => {
  const { vi } = await import("vitest");
  vi.resetModules();
  vi.doMock("react", async (original) => ({ ...await original<typeof import("react")>(), useEffect: (effect: () => void) => effect() }));
  const { LocaleProvider } = await import("@/i18n/client");
  let value = "crm_locale=hr";
  const doc = { get cookie() { return value; }, set cookie(v: string) { value = v; } };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("location", { protocol: "https:" });
  LocaleProvider({ locale: "it", persist: false, children: null });
  expect(value).toBe("crm_locale=hr");
  LocaleProvider({ locale: "it", children: null });
  expect(value).toBe("crm_locale=it; path=/; max-age=31536000; samesite=lax; secure");
  vi.unstubAllGlobals(); vi.doUnmock("react");
});
