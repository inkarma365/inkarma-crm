import { describe, expect, it } from "vitest";
import { NEWS, newsFor, type NewsRelease } from "@/domain/news";
import { NEWS_HR, localizedNews } from "@/i18n/news-hr";

// W3 removes the `n <= 11` limit: releases 1–11 are published and frozen, later releases are
// translated when they are added to NEWS (every release must then have its NEWS_HR entry).
const FROZEN_MAX_N = 11;
const frozen = NEWS.filter((r) => r.n <= FROZEN_MAX_N);

describe("NEWS_HR (Croatian Novosti)", () => {
  it.each(frozen.map((r) => [r.n]))("release %i has a translation with the same items", (n) => {
    const release = NEWS.find((r) => r.n === n)!;
    const hr = NEWS_HR[n];
    expect(hr).toBeDefined();
    expect(hr.items).toHaveLength(release.items.length);
  });

  it.each(frozen.map((r) => [r.n]))("release %i has no empty strings", (n) => {
    const hr = NEWS_HR[n];
    expect(hr.title.trim()).not.toBe("");
    for (const item of hr.items) {
      expect(item.title.trim()).not.toBe("");
      expect(item.text.trim()).not.toBe("");
    }
  });

  it("has no releases that are missing from NEWS", () => {
    const known = new Set(NEWS.map((r) => r.n));
    for (const key of Object.keys(NEWS_HR)) {
      expect(known.has(Number(key)), `NEWS_HR[${key}] is not in NEWS`).toBe(true);
    }
  });
});

describe("localizedNews (Croatian Novosti by original item index)", () => {
  // Item 0 and item 2 are admin-only: for a user, the visible items are at indexes 1 and 3 of NEWS.
  const releases: NewsRelease[] = [
    {
      n: 2,
      date: "2026-01-01",
      title: "Dva",
      items: [
        { title: "Admin A", text: "a", adminOnly: true },
        { title: "User B", text: "b" },
        { title: "Admin C", text: "c", adminOnly: true },
        { title: "User D", text: "d" },
      ],
    },
  ];
  const translations = {
    2: {
      title: "Dvije",
      items: [
        { title: "HR A", text: "ha" },
        { title: "HR B", text: "hb" },
        { title: "HR C", text: "hc" },
        { title: "HR D", text: "hd" },
      ],
    },
  };

  it("for a user, hidden admin-only items do not shift the translations", () => {
    const [release] = localizedNews("user", "hr", releases, translations);
    expect(release.title).toBe("Dvije");
    expect(release.items.map((i) => [i.title, i.text])).toEqual([
      ["HR B", "hb"],
      ["HR D", "hd"],
    ]);
  });

  it("for an admin, every item gets the translation at its own index", () => {
    const [release] = localizedNews("admin", "hr", releases, translations);
    expect(release.items.map((i) => i.title)).toEqual(["HR A", "HR B", "HR C", "HR D"]);
  });

  it("keeps the admin-only flag of the Italian item", () => {
    const [release] = localizedNews("admin", "hr", releases, translations);
    expect(release.items.map((i) => i.adminOnly)).toEqual([true, undefined, true, undefined]);
  });

  it("Italian locale returns exactly newsFor", () => {
    expect(localizedNews("user", "it", releases, translations)).toEqual(newsFor("user", releases));
  });

  it("a release without a translation falls back to Italian", () => {
    expect(localizedNews("user", "hr", releases, {})).toEqual(newsFor("user", releases));
  });

  it("on the real NEWS, each visible Croatian item is the translation at its original index", () => {
    for (const role of ["user", "admin"] as const) {
      // Only the frozen releases: a newer one added by another branch has no translation yet.
      for (const release of localizedNews(role, "hr").filter((r) => r.n <= FROZEN_MAX_N)) {
        const source = NEWS.find((r) => r.n === release.n)!;
        const expected = source.items
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => role === "admin" || !item.adminOnly)
          .map(({ index }) => NEWS_HR[release.n].items[index].title);
        expect(release.items.map((i) => i.title), `${role} release ${release.n}`).toEqual(expected);
      }
    }
  });
});
