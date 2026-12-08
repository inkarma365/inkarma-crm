import { describe, expect, it } from "vitest";
import {
  dedupeAddresses,
  displayName,
  domainOf,
  formatMailAddress,
  isEmailAddress,
  normalizeAddress,
  normalizeAddressList,
  parseAddress,
  parseAddressList,
} from "@/domain/mail/addresses";
import { heuristicSignals, parseAuthenticationResults, parseListId, parseSpamScore } from "@/domain/mail/heuristics";
import { matchRules, type RuleSubject } from "@/domain/mail/rules";
import { makeSnippet, SNIPPET_MAX, stripQuotedText, truncateUtf8 } from "@/domain/mail/text";
import {
  ancestorIds,
  normalizeMessageId,
  normalizeSubject,
  parseMessageIds,
  pickThreadBySubject,
  pickThreadId,
  type ThreadCandidate,
} from "@/domain/mail/thread";
import { mailViewHref, MAIL_VIEWS, type MailRule } from "@/domain/mail/types";
import { bestUnsubscribeMethod, parseListUnsubscribe } from "@/domain/mail/unsubscribe";

describe("addresses", () => {
  it("parses the common forms and keeps commas inside quotes", () => {
    expect(parseAddress("Mario Rossi <Mario@Example.com>")).toEqual({ name: "Mario Rossi", address: "mario@example.com" });
    expect(parseAddress('"Rossi, Mario" <m@example.com>')).toEqual({ name: "Rossi, Mario", address: "m@example.com" });
    expect(parseAddress("  m@example.com ")).toEqual({ name: "", address: "m@example.com" });
    const list = parseAddressList('"Rossi, Mario" <m@example.com>; anna@example.org,\nboh, M@example.com');
    expect(list.addresses).toEqual([
      { name: "Rossi, Mario", address: "m@example.com" },
      { name: "", address: "anna@example.org" },
    ]);
    expect(list.invalid).toEqual(["boh"]);
  });

  it("validates", () => {
    for (const ok of ["a@b.it", "nome.cognome+tag@sub.example.com", "a@città.it"]) expect(isEmailAddress(ok), ok).toBe(true);
    for (const no of ["a", "a@b", "a @b.it", "a@@b.it", "<a@b.it>", "a@b.it\r\nBcc: x@y.it", "a@-b.it"]) {
      expect(isEmailAddress(no), no).toBe(false);
    }
    expect(normalizeAddress({ name: "X", address: "undisclosed-recipients" })).toBeNull();
    expect(normalizeAddressList([{ name: "A@B.it", address: "a@b.it" }, null])).toEqual([{ name: "", address: "a@b.it" }]);
  });

  it("formats, dedupes, domain and display name", () => {
    const a = { name: 'Rossi "Mario", srl.', address: "m@example.com" };
    expect(parseAddress(formatMailAddress(a))).toEqual(a);
    expect(formatMailAddress({ name: "", address: "m@example.com" })).toBe("m@example.com");
    expect(
      dedupeAddresses(
        [{ name: "", address: "a@b.it" }, { name: "Anna", address: "A@b.it" }, { name: "", address: "me@b.it" }],
        ["ME@b.it"],
      ),
    ).toEqual([{ name: "Anna", address: "a@b.it" }]);
    expect(domainOf("x@Sub.Example.COM")).toBe("sub.example.com");
    expect(domainOf("nulla")).toBe("");
    expect(displayName({ name: "  ", address: "a@b.it" })).toBe("a@b.it");
  });
});

describe("thread", () => {
  it("normalizes subjects with Italian and foreign prefixes", () => {
    for (const s of ["Re: Preventivo", "R: Re: preventivo", "Fwd:Preventivo", "I:  Preventivo", "AW: Preventivo", "RE[2]: Preventivo"]) {
      expect(normalizeSubject(s), s).toBe("preventivo");
    }
    expect(normalizeSubject("Riunione: lunedì")).toBe("riunione: lunedì");
  });

  it("reads message ids", () => {
    expect(parseMessageIds("<a@x> junk <b@x>\r\n <a@x>")).toEqual(["<a@x>", "<b@x>"]);
    expect(normalizeMessageId("a@x")).toBe("<a@x>");
    expect(normalizeMessageId(" <a@x> ")).toBe("<a@x>");
    expect(normalizeMessageId("niente")).toBeNull();
    expect(ancestorIds("<c@x>", ["<a@x>", "<b@x>", "<c@x>"])).toEqual(["<c@x>", "<b@x>", "<a@x>"]);
  });

  it("takes the thread of the nearest known ancestor", () => {
    const known = new Map([["<a@x>", "t1"], ["<b@x>", "t2"]]);
    expect(pickThreadId(known, "<zz@x>", ["<a@x>", "<b@x>"])).toBe("t2");
    expect(pickThreadId(known, "<a@x>", ["<b@x>"])).toBe("t1");
    expect(pickThreadId(known, null, [])).toBeNull();
  });

  it("falls back to subject + participants within 30 days, only for replies", () => {
    const date = new Date("2026-12-02T10:00:00Z");
    const base: ThreadCandidate = {
      threadId: "t1",
      subject: "Preventivo",
      participants: ["a@x.it", "me@x.it"],
      date: new Date("2026-11-20T10:00:00Z"),
    };
    const reply = { subject: "Re: Preventivo", participants: ["ME@x.it", "a@x.it"], date };
    expect(pickThreadBySubject(reply, [base])).toBe("t1");
    expect(pickThreadBySubject(reply, [{ ...base, participants: ["b@x.it", "me@x.it"] }])).toBeNull();
    expect(pickThreadBySubject(reply, [{ ...base, date: new Date("2026-10-01T10:00:00Z") }])).toBeNull();
    // recurring notifications with the same subject stay apart
    expect(pickThreadBySubject({ ...reply, subject: "Preventivo" }, [base])).toBeNull();
    // the original synced after its reply still joins it
    expect(pickThreadBySubject({ ...reply, subject: "Preventivo" }, [{ ...base, subject: "R: Preventivo" }])).toBe("t1");
    expect(pickThreadBySubject({ ...reply, subject: "Re:" }, [{ ...base, subject: "" }])).toBeNull();
  });
});

describe("text", () => {
  it("removes quoted text", () => {
    const body = "Va bene, grazie.\n\nIl giorno 1 dicembre 2026 alle ore 10:00 Anna <a@x.it> ha\nscritto:\n> Ciao";
    expect(stripQuotedText(body)).toBe("Va bene, grazie.");
    expect(stripQuotedText("Ok\n> citato\nfine")).toBe("Ok\nfine");
    expect(stripQuotedText("Sì\r\n\r\nDa: Anna\r\nInviato: lunedì\r\nOggetto: x")).toBe("Sì");
    expect(stripQuotedText("Sì\n-----Messaggio originale-----\nvecchio")).toBe("Sì");
    expect(stripQuotedText("Il preventivo è pronto")).toBe("Il preventivo è pronto");
  });

  it("makes a snippet and truncates by bytes without cutting characters", () => {
    expect(makeSnippet("Ciao\n\n  mondo")).toBe("Ciao mondo");
    expect(makeSnippet("> solo citazione")).toBe("> solo citazione");
    expect([...makeSnippet("x".repeat(1000))]).toHaveLength(SNIPPET_MAX);
    expect(truncateUtf8("abc", 10)).toEqual({ text: "abc", truncated: false });
    expect(truncateUtf8("aèè", 4)).toEqual({ text: "aè", truncated: true });
  });
});

describe("List-Unsubscribe", () => {
  it("one-click needs https and the post header", () => {
    const header = "<mailto:leave@example.com?subject=Disiscrivi%20me&body=via>, <https://example.com/u?a=1,2>";
    expect(parseListUnsubscribe(header, "List-Unsubscribe=One-Click")).toEqual({
      oneClickUrl: "https://example.com/u?a=1,2",
      httpUrl: "https://example.com/u?a=1,2",
      mailto: { to: "leave@example.com", subject: "Disiscrivi me", body: "via" },
    });
    expect(parseListUnsubscribe(header, null).oneClickUrl).toBeUndefined();
    expect(parseListUnsubscribe(header, true).oneClickUrl).toBeDefined();
    expect(parseListUnsubscribe("<http://example.com/u>", true)).toEqual({ httpUrl: "http://example.com/u" });
    expect(parseListUnsubscribe("<http://a.example.com/u>, <https://b.example.com/u>").httpUrl).toBe("https://b.example.com/u");
  });

  it("ignores garbage and header injection", () => {
    for (const h of [
      "", "https://example.com/nobrackets", "<javascript:alert(1)>", "<>", "<mailto:>", "<ftp://x>",
      "<https://user:pass@example.com/>", "<not a url>",
    ]) {
      expect(parseListUnsubscribe(h, true), h).toEqual({});
    }
    expect(parseListUnsubscribe("<mailto:a@example.com?subject=x%0D%0ABcc:%20y@example.com&body=%E0%A4%A>").mailto).toEqual({
      to: "a@example.com",
      subject: "x Bcc: y@example.com",
    });
  });

  it("orders the methods", () => {
    expect(bestUnsubscribeMethod({ oneClickUrl: "https://x", mailto: { to: "a@x.it" } })).toBe("one_click");
    expect(bestUnsubscribeMethod({ mailto: { to: "a@x.it" }, httpUrl: "https://x" })).toBe("mailto");
    expect(bestUnsubscribeMethod({ httpUrl: "https://x" })).toBe("link");
    expect(bestUnsubscribeMethod({})).toBeNull();
  });
});

describe("heuristics", () => {
  it("reads Rspamd headers", () => {
    expect(parseSpamScore({ "X-Spamd-Result": "default: False [3.50 / 15.00];\n\tSYM(1.00)[]" })).toBe(3.5);
    expect(parseSpamScore({ "x-rspamd-score": "-1.2" })).toBe(-1.2);
    expect(parseSpamScore({ "x-rspamd-score": "abc" })).toBeNull();
    expect(heuristicSignals({ "X-Rspamd-Score": "15.1" }).spamCertain).toBe(true);
    expect(heuristicSignals({ "X-Spam": "Yes" }).spamCertain).toBe(true);
    expect(heuristicSignals({ "X-Spam": "No", "X-Rspamd-Score": "14.9" }).spamCertain).toBe(false);
  });

  it("bulk and automated", () => {
    const news = heuristicSignals({ "List-Id": "Notizie <News.Example.com>", "List-Unsubscribe": "<https://x>" });
    expect(news).toMatchObject({ isBulk: true, listId: "news.example.com", isAutomated: false });
    expect(heuristicSignals({ Precedence: "bulk" }).isBulk).toBe(true);
    expect(heuristicSignals({ "Auto-Submitted": "auto-generated" }).isAutomated).toBe(true);
    expect(heuristicSignals({ "Auto-Submitted": "no" }).isAutomated).toBe(false);
    expect(heuristicSignals({})).toEqual({
      isBulk: false, isAutomated: false, spamCertain: false, authFailed: false,
      spamScore: null, auth: {}, listId: null, notes: [],
    });
    expect(parseListId("")).toBeNull();
  });

  it("trusts only the topmost Authentication-Results", () => {
    const ours = "mx.example.com; spf=softfail (sender; dmarc=pass) smtp.mailfrom=x; dkim=fail; dmarc=fail header.from=x";
    const forged = "evil; spf=pass; dkim=pass; dmarc=pass";
    const signals = heuristicSignals({ "authentication-results": [ours, forged] });
    expect(signals.auth).toEqual({ spf: "softfail", dkim: "fail", dmarc: "fail" });
    expect(signals.authFailed).toBe(true);
    expect(signals.notes.join()).toMatch(/Mittente non verificato/);
    expect(parseAuthenticationResults("mx; dkim=fail; dkim=pass").dkim).toBe("pass");
    expect(heuristicSignals({ "authentication-results": "mx; spf=fail; dkim=fail" }).authFailed).toBe(true);
    expect(heuristicSignals({ "authentication-results": "mx; spf=fail; dkim=pass; dmarc=pass" }).authFailed).toBe(false);
  });
});

describe("rules", () => {
  const rule = (id: string, extra: Partial<MailRule>): MailRule => ({
    id, accountId: null, name: id, enabled: true, sortOrder: 0, conditions: {}, actions: {}, ...extra,
  });
  const message: RuleSubject = {
    accountId: "a1",
    fromAddress: "news@mail.example.com",
    fromName: "Le Notizie",
    to: [{ name: "Info", address: "info@example.org" }],
    cc: [],
    subject: "Offerta di DICEMBRE",
    listId: "news.example.com",
  };

  it("ANDs the conditions, case-insensitively", () => {
    const yes = rule("yes", {
      conditions: { fromDomain: "Example.com", subjectContains: "dicembre", fromContains: "notizie", toContains: "info@", listId: "<NEWS.example.com>" },
    });
    const no = rule("no", { conditions: { fromDomain: "example.com", subjectContains: "gennaio" } });
    const lookalike = rule("lookalike", { conditions: { fromDomain: "ample.com" } });
    expect(matchRules([yes, no, lookalike], message).matched.map((r) => r.id)).toEqual(["yes"]);
    expect(matchRules([rule("cat", { conditions: { category: "newsletter" } })], message).matched).toEqual([]);
    expect(matchRules([rule("cat", { conditions: { category: "newsletter" } })], { ...message, category: "newsletter" }).matched).toHaveLength(1);
  });

  it("matches the exact sender address without catching longer ones", () => {
    const exact = rule("exact", { conditions: { fromAddress: "NEWS@mail.example.com" } });
    expect(matchRules([exact], message).matched).toHaveLength(1);
    expect(matchRules([exact], { ...message, fromAddress: "breakingnews@mail.example.com" }).matched).toEqual([]);
  });

  it("skips empty, disabled and other-mailbox rules", () => {
    const conditions = { fromContains: "news" };
    const rules = [
      rule("empty", {}),
      rule("blank", { conditions: { fromContains: "  " } }),
      rule("off", { conditions, enabled: false }),
      rule("other", { conditions, accountId: "a2" }),
      rule("mine", { conditions, accountId: "a1" }),
    ];
    expect(matchRules(rules, message).matched.map((r) => r.id)).toEqual(["mine"]);
  });

  it("first move wins, in sortOrder; switches add up", () => {
    const conditions = { fromContains: "news" };
    const { actions, matched } = matchRules(
      [
        rule("late", { sortOrder: 5, conditions, actions: { moveTo: "trash", setPriority: 3, skipAi: true, notify: true } }),
        rule("early", { sortOrder: 1, conditions, actions: { moveTo: "archive", setPriority: 0, markRead: true, notify: false } }),
      ],
      message,
    );
    expect(matched.map((r) => r.id)).toEqual(["early", "late"]);
    expect(actions).toEqual({ moveTo: "archive", setPriority: 0, markRead: true, notify: false, skipAi: true });
  });
});

describe("views", () => {
  it("have the slugs and URLs of the design", () => {
    expect(MAIL_VIEWS.map((v) => v.slug)).toEqual([
      "arrivo", "approvare", "bozze", "importanti", "rispondere", "attesa", "stella", "rimandate", "newsletter", "spam",
    ]);
    expect(mailViewHref("arrivo")).toBe("/posta");
    expect(mailViewHref("approvare")).toBe("/posta/approvare");
    expect(mailViewHref("bozze")).toBe("/posta/bozze");
    expect(mailViewHref("spam")).toBe("/posta/vista/spam");
  });
});
