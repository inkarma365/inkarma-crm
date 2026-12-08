import { describe, expect, it } from "vitest";
import {
  categoryOfSearch,
  emptyListText,
  hasSearchToken,
  listApiUrl,
  listKey,
  mailSearch,
  readUrlState,
  scopeHref,
  scopeTitle,
  setSearchCategory,
  toggleSearchToken,
} from "@/components/mail/client/url-state";
import { isFullBleed } from "@/components/shell/main-frame";

describe("l'indirizzo è lo stato della posta", () => {
  it("legge m, q e ordine", () => {
    expect(readUrlState(new URLSearchParams("m=abc&q=da%3Ainfo%40example.com&ordine=importanza"))).toEqual({
      m: "abc",
      q: "da:info@example.com",
      sort: "importanza",
    });
    expect(readUrlState(new URLSearchParams("ordine=boh"))).toEqual({ m: null, q: "", sort: "data" });
  });

  it("costruisce i percorsi di viste, caselle e cartelle", () => {
    expect(scopeHref({ kind: "view", view: "arrivo" })).toBe("/posta");
    expect(scopeHref({ kind: "view", view: "approvare" })).toBe("/posta/approvare");
    expect(scopeHref({ kind: "view", view: "stella" })).toBe("/posta/vista/stella");
    expect(scopeHref({ kind: "account", accountId: "a1", folderId: null })).toBe("/posta/casella/a1");
    expect(scopeHref({ kind: "account", accountId: "a1", folderId: "f2" })).toBe("/posta/casella/a1/f2");
  });

  it("chiede la lista giusta all'API", () => {
    expect(listApiUrl({ kind: "view", view: "arrivo" }, { q: "  ", sort: "data" })).toBe("/api/posta/messaggi?vista=arrivo");
    const url = new URL(
      listApiUrl({ kind: "account", accountId: "a1", folderId: "f2" }, { q: " ciao ", sort: "importanza" }, { cursor: "c", limit: 80 }),
      "http://localhost",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      casella: "a1",
      cartella: "f2",
      q: "ciao",
      ordine: "importanza",
      cursor: "c",
      limite: "80",
    });
  });

  it("cambia solo ciò che gli si chiede", () => {
    expect(mailSearch("?q=ciao", { m: "1" })).toBe("?q=ciao&m=1");
    expect(mailSearch("?q=ciao&m=1", { m: null })).toBe("?q=ciao");
    expect(mailSearch("?m=1", { q: "   " })).toBe("?m=1");
    expect(mailSearch("?ordine=importanza", { sort: "data" })).toBe("");
    expect(listKey({ kind: "view", view: "arrivo" }, { q: "a ", sort: "data" })).toBe(
      listKey({ kind: "view", view: "arrivo" }, { q: "a", sort: "data" }),
    );
  });

  it("i filtri scrivono gli operatori nella ricerca, rispettando le virgolette", () => {
    const q = 'oggetto:"sito nuovo" preventivo';
    const unread = toggleSearchToken(q, "è:nonletta");
    expect(unread).toBe(`${q} è:nonletta`);
    expect(hasSearchToken(unread, "è:nonletta")).toBe(true);
    expect(toggleSearchToken(unread, "è:nonletta")).toBe(q);
    const withCategory = setSearchCategory(q, "amministrazione");
    expect(categoryOfSearch(withCategory)).toBe("amministrazione");
    expect(setSearchCategory(withCategory, null)).toBe(q);
  });

  it("titoli e stati vuoti", () => {
    const accounts = [{ id: "a1", name: "Supporto", folders: [{ id: "f1", name: "INBOX", specialUse: "inbox" as const }] }];
    expect(scopeTitle({ kind: "view", view: "arrivo" }, accounts)).toBe("Tutte le caselle");
    expect(scopeTitle({ kind: "account", accountId: "a1", folderId: "f1" }, accounts)).toBe("Supporto · Arrivo");
    expect(emptyListText({ kind: "view", view: "arrivo" }, "")).toBe(
      "Nessuna email da leggere. Le bozze da approvare sono in Da approvare.",
    );
    expect(emptyListText({ kind: "view", view: "stella" }, "rossi")).toBe('Nessuna email per "rossi" — prova senza filtri');
  });

  it("solo il client di posta è a tutta larghezza", () => {
    for (const path of ["/posta", "/posta/vista/stella", "/posta/casella/a1", "/posta/approvare"]) {
      expect(isFullBleed(path), path).toBe(true);
    }
    for (const path of ["/", "/postale", "/posta/impostazioni", "/posta/impostazioni/caselle", "/posta/iscrizioni"]) {
      expect(isFullBleed(path), path).toBe(false);
    }
  });
});
