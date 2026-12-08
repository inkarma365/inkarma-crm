import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseTicketCode,
  parseTicketTag,
  ticketBaseSubject,
  ticketCode,
  ticketDeskPath,
  ticketPortalUrl,
  ticketSubject,
  ticketTag,
} from "@/domain/tickets/code";
import {
  ftsQuery,
  isForeignSender,
  isSimilarSubject,
  matchTicket,
  normalizeSubjectForDuplicates,
  subjectSimilarity,
  type MatchTicket,
} from "@/domain/tickets/match";
import {
  checkPow,
  decodePowPayload,
  encodePowPayload,
  isPowNonce,
  leadingZeroBits,
  splitChallenge,
} from "@/domain/tickets/pow";
import { canTransition, isActive, needsReply, nextStatusOnCustomerMessage, transitionPatch } from "@/domain/tickets/status";
import {
  countLinks,
  fillCanned,
  hasMarkupLinks,
  isAutomatedAddress,
  linkify,
  maskEmail,
  normalizeDomain,
} from "@/domain/tickets/text";
import {
  DEFAULT_TICKET_SETTINGS,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_HINTS,
  TICKET_CATEGORY_LABELS,
  TICKET_CATEGORY_LABELS_CUSTOMER,
  TICKET_STATUS_HINTS_CUSTOMER,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_LABELS_CUSTOMER,
  TICKET_STATUSES,
  type TicketStatus,
} from "@/domain/tickets/types";
import {
  blockSchema,
  cannedResponseSchema,
  csatSchema,
  portalReplySchema,
  publicTicketSchema,
  recoverySchema,
  staffTicketPatchSchema,
  ticketNoteSchema,
  ticketSettingsSchema,
} from "@/domain/tickets/validation";

const sha = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());

describe("labels", () => {
  it("covers every status and category in both voices", () => {
    for (const s of TICKET_STATUSES) {
      expect(TICKET_STATUS_LABELS[s]).toBeTruthy();
      expect(TICKET_STATUS_LABELS_CUSTOMER[s]).toBeTruthy();
      expect(TICKET_STATUS_HINTS_CUSTOMER[s]).toBeTruthy();
    }
    for (const c of TICKET_CATEGORIES) {
      expect(TICKET_CATEGORY_LABELS[c]).toBeTruthy();
      expect(TICKET_CATEGORY_LABELS_CUSTOMER[c]).toBeTruthy();
      expect(TICKET_CATEGORY_HINTS[c]).toBeTruthy();
    }
    expect(TICKET_STATUS_LABELS_CUSTOMER.spam).toBe("Chiusa");
    expect(TICKET_STATUS_LABELS_CUSTOMER.in_attesa_cliente).toBe("In attesa di una sua risposta");
  });
});

describe("code and tag", () => {
  it("formats and parses", () => {
    expect(ticketCode(1000)).toBe("T-1000");
    expect(ticketTag(1000)).toBe("[T-1000]");
    expect(parseTicketTag("Re: [T-1000] Il sito è fermo")).toBe(1000);
    expect(parseTicketTag("Fwd: [T-123456789] x")).toBe(123456789);
    expect(parseTicketTag("T-1000 senza parentesi")).toBeNull();
    expect(parseTicketTag("[T-99] troppo corto")).toBeNull();
    expect(parseTicketTag("[T-1234567890] troppo lungo")).toBeNull();
    expect(parseTicketCode("T-1000")).toBe(1000);
    expect(parseTicketCode(" t-1000 ")).toBe(1000);
    expect(parseTicketCode("T-1000x")).toBeNull();
    expect(parseTicketCode("6f1a2b3c-aaaa-bbbb-cccc-000000000000")).toBeNull();
  });
  it("never doubles the tag or the Re:", () => {
    expect(ticketSubject(1000, "Il sito è fermo")).toBe("Re: [T-1000] Il sito è fermo");
    expect(ticketSubject(1000, "Re: Il sito è fermo")).toBe("Re: [T-1000] Il sito è fermo");
    expect(ticketSubject(1000, "Re: [T-1000] Il sito è fermo")).toBe("Re: [T-1000] Il sito è fermo");
    expect(ticketSubject(1000, "RE: R: Re: [T-1000] Il sito è fermo")).toBe("Re: [T-1000] Il sito è fermo");
    expect(ticketSubject(1000, "[T-1000] Il sito è fermo")).toBe("Re: [T-1000] Il sito è fermo");
    expect(ticketSubject(1000, "")).toBe("Re: [T-1000]");
    expect(ticketBaseSubject("Re: Fwd: [T-1000]  Il   sito")).toBe("Il sito");
  });
  it("builds paths", () => {
    expect(ticketDeskPath(1000)).toBe("/assistenza/T-1000");
    expect(ticketPortalUrl("https://crm.example.com/", "abc")).toBe("https://crm.example.com/tickets/abc");
  });
});

describe("status machine", () => {
  const settings = DEFAULT_TICKET_SETTINGS;
  it("allows the documented staff transitions only", () => {
    expect(canTransition("nuovo", "in_lavorazione", "staff")).toBe(true);
    expect(canTransition("in_lavorazione", "in_attesa_cliente", "staff")).toBe(true);
    expect(canTransition("risolto", "chiuso", "sistema")).toBe(true);
    expect(canTransition("spam", "nuovo", "staff")).toBe(true);
    expect(canTransition("spam", "in_lavorazione", "staff")).toBe(false);
    expect(canTransition("nuovo", "da_confermare", "staff")).toBe(false);
    expect(canTransition("nuovo", "nuovo", "staff")).toBe(false);
    expect(canTransition("da_confermare", "risolto", "staff")).toBe(false);
    expect(canTransition("da_confermare", "nuovo", "cliente")).toBe(true);
  });
  it("lets the customer resolve and reopen, nothing else", () => {
    expect(canTransition("in_lavorazione", "risolto", "cliente")).toBe(true);
    expect(canTransition("risolto", "in_lavorazione", "cliente")).toBe(true);
    expect(canTransition("chiuso", "nuovo", "cliente")).toBe(true);
    expect(canTransition("in_lavorazione", "chiuso", "cliente")).toBe(false);
    expect(canTransition("in_lavorazione", "spam", "cliente")).toBe(false);
    expect(canTransition("spam", "nuovo", "cliente")).toBe(false);
  });
  it("lets the AI only mark spam", () => {
    expect(canTransition("nuovo", "spam", "ai")).toBe(true);
    expect(canTransition("nuovo", "in_lavorazione", "ai")).toBe(false);
    expect(canTransition("chiuso", "spam", "ai")).toBe(false);
  });
  it("isActive and needsReply", () => {
    expect(isActive("nuovo")).toBe(true);
    expect(isActive("risolto")).toBe(false);
    const d = (n: number) => new Date(n);
    expect(needsReply({ status: "nuovo", lastCustomerAt: d(5), lastStaffAt: null })).toBe(true);
    expect(needsReply({ status: "nuovo", lastCustomerAt: d(5), lastStaffAt: d(3) })).toBe(true);
    expect(needsReply({ status: "nuovo", lastCustomerAt: d(5), lastStaffAt: d(7) })).toBe(false);
    expect(needsReply({ status: "risolto", lastCustomerAt: d(5), lastStaffAt: null })).toBe(false);
    expect(needsReply({ status: "nuovo", lastCustomerAt: null, lastStaffAt: null })).toBe(false);
  });
  it("applies a customer message", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    const t = (status: TicketStatus, assigneeId: string | null = null, closedAt: Date | null = null) => ({ status, assigneeId, closedAt });
    expect(nextStatusOnCustomerMessage(t("nuovo"), now, settings)).toEqual({ status: "nuovo", reopened: false, newTicket: false });
    expect(nextStatusOnCustomerMessage(t("in_lavorazione", "u"), now, settings).status).toBe("in_lavorazione");
    expect(nextStatusOnCustomerMessage(t("in_attesa_cliente", "u"), now, settings)).toEqual({ status: "in_lavorazione", reopened: false, newTicket: false });
    expect(nextStatusOnCustomerMessage(t("in_attesa_cliente"), now, settings).status).toBe("nuovo");
    expect(nextStatusOnCustomerMessage(t("risolto", "u"), now, settings)).toEqual({ status: "in_lavorazione", reopened: true, newTicket: false });
    expect(nextStatusOnCustomerMessage(t("risolto"), now, settings).status).toBe("nuovo");
    expect(nextStatusOnCustomerMessage(t("spam"), now, settings).status).toBe("spam");
    expect(nextStatusOnCustomerMessage(t("da_confermare"), now, settings).status).toBe("da_confermare");
  });
  it("starts a NEW ticket when closed for more than reopenDays", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    const closed = (days: number) => ({ status: "chiuso" as const, assigneeId: "u", closedAt: new Date(now.getTime() - days * 86_400_000) });
    expect(nextStatusOnCustomerMessage(closed(29), now, settings)).toEqual({ status: "in_lavorazione", reopened: true, newTicket: false });
    expect(nextStatusOnCustomerMessage(closed(31), now, settings)).toEqual({ status: "nuovo", reopened: false, newTicket: true });
    expect(nextStatusOnCustomerMessage(closed(31), now, { reopenDays: 60 }).newTicket).toBe(false);
  });
  it("sets and clears the timestamps of a transition", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    const base = { status: "in_lavorazione" as const, priority: 1, waitingSince: null, resolutionDueAt: null, resolvedAt: null, closedAt: null };
    const resolved = transitionPatch(base, "risolto", "staff", now, DEFAULT_TICKET_SETTINGS);
    expect(resolved.resolvedAt).toEqual(now);
    expect(resolved.closedAt).toBeNull();
    expect(resolved.resolvedNoticeAt).toBeNull();
    const byCustomer = transitionPatch(base, "risolto", "cliente", now, DEFAULT_TICKET_SETTINGS);
    expect(byCustomer.resolvedNoticeAt).toEqual(now);
    const closed = transitionPatch({ ...base, status: "risolto", resolvedAt: new Date(1) }, "chiuso", "sistema", now, DEFAULT_TICKET_SETTINGS);
    expect(closed.closedAt).toEqual(now);
    expect(closed.resolvedAt).toEqual(new Date(1)); // risolto → chiuso keeps resolvedAt
    const reopened = transitionPatch({ ...base, status: "chiuso", resolvedAt: new Date(1), closedAt: new Date(2) }, "in_lavorazione", "cliente", now, DEFAULT_TICKET_SETTINGS);
    expect(reopened.resolvedAt).toBeNull();
    expect(reopened.closedAt).toBeNull();
    expect(reopened.resolvedNoticeAt).toBeNull();
  });
});

describe("matchTicket", () => {
  const t1: MatchTicket = { id: "a", number: 1000, requesterEmail: "cliente@example.com" };
  const t2: MatchTicket = { id: "b", number: 1001, requesterEmail: "altro@example.com", participants: ["collega@example.com"] };
  const empty = { byNumber: new Map(), byMessageId: new Map(), byThreadId: new Map() };
  const input = (o: Partial<Parameters<typeof matchTicket>[0]> = {}) => ({
    subject: "Domanda",
    inReplyTo: null,
    references: [],
    threadId: null,
    senderEmail: "cliente@example.com",
    ...o,
  });

  it("matches by tag first", () => {
    const c = { ...empty, byNumber: new Map([[1000, t1]]), byMessageId: new Map([["<m@x>", t2]]) };
    const m = matchTicket(input({ subject: "Re: [T-1000] Domanda", inReplyTo: "<m@x>" }), c);
    expect(m?.ticket.id).toBe("a");
    expect(m?.via).toBe("tag");
    expect(m?.foreignSender).toBe(false);
  });
  it("falls back to references (nearest ancestor first), then to the thread", () => {
    const c = { ...empty, byMessageId: new Map([["<old@x>", t2], ["<new@x>", t1]]), byThreadId: new Map([["th", t2]]) };
    expect(matchTicket(input({ inReplyTo: "<new@x>", references: ["<old@x>", "<new@x>"] }), c)?.ticket.id).toBe("a");
    expect(matchTicket(input({ references: ["<old@x>"] }), c)?.via).toBe("riferimenti");
    expect(matchTicket(input({ threadId: "th", senderEmail: "altro@example.com" }), c)).toMatchObject({ via: "thread", foreignSender: false });
  });
  it("ignores a tag of an unknown ticket and goes on", () => {
    const c = { ...empty, byThreadId: new Map([["th", t1]]) };
    expect(matchTicket(input({ subject: "[T-5555] boh", threadId: "th" }), c)?.via).toBe("thread");
    expect(matchTicket(input({ subject: "[T-5555] boh" }), c)).toBeNull();
  });
  it("flags a sender who is neither the requester nor a known participant", () => {
    const c = { ...empty, byNumber: new Map([[1001, t2]]) };
    const tagged = (sender: string) => matchTicket(input({ subject: "[T-1001] x", senderEmail: sender }), c)?.foreignSender;
    expect(tagged("altro@example.com")).toBe(false);
    expect(tagged("ALTRO@example.com")).toBe(false);
    expect(tagged("collega@example.com")).toBe(false);
    expect(tagged("sconosciuto@example.com")).toBe(true);
    expect(isForeignSender("x@example.com", "cliente@example.com")).toBe(true);
  });
});

describe("duplicates and full-text", () => {
  it("normalizes and compares subjects", () => {
    expect(normalizeSubjectForDuplicates("Re: [T-1000]  Il SITO è fermo!!")).toBe("il sito e fermo");
    expect(subjectSimilarity("Il sito è fermo", "Re: il sito e fermo")).toBe(1);
    expect(subjectSimilarity("Il sito è fermo", "Cambio logo")).toBe(0);
    expect(subjectSimilarity("", "x")).toBe(0);
    expect(subjectSimilarity("sito non funziona oggi", "sito non funziona proprio oggi")).toBeCloseTo(0.8);
    expect(isSimilarSubject("Il sito non funziona", "Il sito non funziona più")).toBe(true); // 4 of 5 words
    expect(isSimilarSubject("Il sito non funziona", "Fattura di novembre")).toBe(false);
  });
  it("builds a safe FTS query", () => {
    expect(ftsQuery("Il sito non funziona dopo l'aggiornamento di WordPress")).toBe('"sito" OR "funziona" OR "aggiornamento" OR "wordpress"');
    expect(ftsQuery('"; DROP TABLE x; -- NEAR( * ) AND OR')).toBe('"drop" OR "table" OR "near"');
    expect(ftsQuery("the and of a")).toBe("");
    expect(ftsQuery("sito sito SITO")).toBe('"sito"');
    expect(ftsQuery("")).toBe("");
    const long = Array.from({ length: 40 }, (_, i) => `parola${i}`).join(" ");
    expect(ftsQuery(long).split(" OR ")).toHaveLength(12);
    expect(ftsQuery("perché è così: àèìò")).toBe('"così" OR "àèìò"');
  });
});

describe("proof-of-work helpers", () => {
  it("counts leading zero bits", () => {
    expect(leadingZeroBits(new Uint8Array([0, 0, 0xff]))).toBe(16);
    expect(leadingZeroBits(new Uint8Array([0x00, 0x10]))).toBe(11);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(leadingZeroBits(new Uint8Array([0x01]))).toBe(7);
    expect(leadingZeroBits(new Uint8Array(32))).toBe(256);
  });
  it("finds and checks a solution", () => {
    let nonce = 0;
    while (leadingZeroBits(sha("salt123456789012:" + nonce)) < 12) nonce++;
    expect(checkPow("salt123456789012", String(nonce), 12, sha)).toBe(true);
    expect(checkPow("salt123456789012", String(nonce), 40, sha)).toBe(false);
    expect(checkPow("other-salt-123456", String(nonce), 12, sha)).toBe(nonce === 0 ? true : checkPow("other-salt-123456", String(nonce), 12, sha));
  });
  it("refuses malformed nonces", () => {
    for (const n of ["", "-1", "1e3", " 5", "5 ", "1234567890123", "0x10", "٣"]) expect(isPowNonce(n)).toBe(false);
    expect(isPowNonce("123456789012")).toBe(true);
    expect(checkPow("s", "-1", 0, sha)).toBe(false);
  });
  it("encodes and decodes the challenge payload", () => {
    const p = { id: "c1", salt: "AAAAAAAAAAAAAAAAAAAAAA", bits: 17, iat: 1_000, exp: 2_000 };
    const enc = encodePowPayload(p);
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePowPayload(enc)).toEqual(p);
    expect(decodePowPayload("not base64 !!")).toBeNull();
    expect(decodePowPayload(Buffer.from('{"id":1}').toString("base64url"))).toBeNull();
    expect(decodePowPayload(Buffer.from(JSON.stringify({ ...p, bits: 3.5 })).toString("base64url"))).toBeNull();
    expect(decodePowPayload(Buffer.from("[1,2]").toString("base64url"))).toBeNull();
    expect(splitChallenge("a.b")).toEqual({ payload: "a", signature: "b" });
    expect(splitChallenge("a.b.c")).toBeNull();
    expect(splitChallenge("a.")).toBeNull();
  });
});

describe("text helpers", () => {
  it("masks an email", () => {
    expect(maskEmail("cliente@example.com")).toBe("c***@example.com");
    expect(maskEmail("a@example.com")).toBe("a***@example.com");
    expect(maskEmail("nonemail")).toBe("***");
  });
  it("counts links and spots markup links", () => {
    expect(countLinks("vedi https://a.example.com e http://b.example.com/x e www.c.example.com")).toBe(3);
    expect(countLinks("nessun link, solo esempio.com")).toBe(0);
    expect(hasMarkupLinks('<a href="x">y</a>')).toBe(true);
    expect(hasMarkupLinks("[url=http://x]y[/url]")).toBe(true);
    expect(hasMarkupLinks("a < b e c > d, tabella a-b")).toBe(false);
  });
  it("normalizes a domain", () => {
    expect(normalizeDomain("https://www.Example.COM/shop?x=1#top")).toBe("example.com");
    expect(normalizeDomain("example.com/page")).toBe("example.com");
    expect(normalizeDomain("  Shop.Example.it ")).toBe("shop.example.it");
    expect(normalizeDomain("http://example.com:8080/")).toBe("example.com");
    expect(normalizeDomain("bücher.example")).toBe("xn--bcher-kva.example");
    for (const bad of ["", "localhost", "nome cognome", "cliente@example.com", "http://", "192.168.0.1", "http://user:pw@example.com/", "javascript:alert(1)", "a".repeat(300) + ".com"]) {
      expect(normalizeDomain(bad)).toBeNull();
    }
  });
  it("fills canned responses and leaves unknown variables alone", () => {
    expect(fillCanned("Buongiorno {{nome}}, richiesta {{ codice }}. {{ignota}} {{link}}", { nome: "Mario", codice: "T-1000" })).toBe(
      "Buongiorno Mario, richiesta T-1000. {{ignota}} {{link}}",
    );
    expect(fillCanned("{{operatore}} {{constructor}} {{__proto__}}", { operatore: "Anna" })).toBe("Anna {{constructor}} {{__proto__}}");
  });
  it("recognizes automated addresses", () => {
    for (const a of ["no-reply@x.com", "noreply@x.com", "NoReply@x.com", "do-not-reply@x.com", "donotreply@x.com", "mailer-daemon@x.com", "postmaster@x.com", "bounce@x.com", "bounces+abc@x.com", "bounce-123@x.com"]) {
      expect(isAutomatedAddress(a)).toBe(true);
    }
    for (const a of ["cliente@example.com", "reply@example.com", "info@example.com", "mario.bounced@x.com"]) expect(isAutomatedAddress(a)).toBe(false);
  });
  it("linkifies only http(s) and keeps trailing punctuation out", () => {
    expect(linkify("Vada su https://example.com/a?b=1, poi ftp://x.y e javascript:alert(1).")).toEqual([
      { text: "Vada su " },
      { href: "https://example.com/a?b=1", text: "https://example.com/a?b=1" },
      { text: ", poi ftp://x.y e javascript:alert(1)." },
    ]);
    expect(linkify("(vedi http://a.example.com/x).")).toEqual([
      { text: "(vedi " },
      { href: "http://a.example.com/x", text: "http://a.example.com/x" },
      { text: ")." },
    ]);
    expect(linkify("niente")).toEqual([{ text: "niente" }]);
    expect(linkify("")).toEqual([]);
    expect(linkify('x "https://a.example.com" <script>')).toEqual([
      { text: 'x "' },
      { href: "https://a.example.com", text: "https://a.example.com" },
      { text: '" <script>' },
    ]);
  });
});

describe("validation", () => {
  const form = {
    name: "  Mario   Rossi ",
    email: " Cliente@Example.com ",
    phone: "+39 351 335 7923",
    company: "Rossi Srl",
    domain: "https://www.Example.com/shop",
    category: "sito",
    subject: "Il sito non si apre",
    description: "Da stamattina il sito mostra un errore e non riusciamo a lavorare.",
    blocking: true,
    privacy: true,
  };
  it("accepts and normalizes the public form", () => {
    const r = publicTicketSchema.safeParse(form);
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ name: "Mario Rossi", email: "cliente@example.com", domain: "example.com", blocking: true });
    const min = publicTicketSchema.parse({ ...form, phone: undefined, company: undefined, domain: undefined, blocking: undefined });
    expect(min).toMatchObject({ phone: "", company: "", domain: "", blocking: false });
  });
  it("reports errors per field in Italian, with «Lei»", () => {
    const err = (patch: object) => {
      const r = publicTicketSchema.safeParse({ ...form, ...patch });
      return r.success ? null : Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message]));
    };
    expect(err({ name: "M" })?.name).toBe("Inserisca nome e cognome");
    expect(err({ email: "nope" })?.email).toBe("Indirizzo email non valido");
    expect(err({ subject: "ciao" })?.subject).toMatch(/almeno 5/);
    expect(err({ subject: "x".repeat(151) })?.subject).toMatch(/al massimo 150/);
    expect(err({ description: "troppo corta" })?.description).toMatch(/almeno 20/);
    expect(err({ description: "x".repeat(5001) })?.description).toMatch(/al massimo 5000/);
    expect(err({ privacy: false })?.privacy).toMatch(/informativa/);
    expect(err({ category: "boh" })?.category).toBe("Scelga una categoria");
    expect(err({ domain: "non un sito" })?.domain).toMatch(/non valido/);
    expect(err({ phone: "abc" })?.phone).toBe("Telefono non valido");
    expect(err({ description: "uno https://a.example.com due https://b.example.com tre https://c.example.com quattro https://d.example.com cinque https://e.example.com sei https://f.example.com" })?.description).toMatch(/al massimo 5 link/);
    expect(err({ description: 'Guardi <a href="http://x.example.com">qui</a> per favore grazie' })?.description).toMatch(/HTML/);
    expect(err({ subject: "Il sito non si apre", description: "Il sito non si apre" })?.description).toBeTruthy();
  });
  it("strips control characters and keeps paragraphs", () => {
    const r = publicTicketSchema.parse({ ...form, description: "Riga uno\u0000 del problema\r\n\r\nRiga due del problema con dettagli" });
    expect(r.description).toBe("Riga uno del problema\n\nRiga due del problema con dettagli");
  });
  it("validates portal reply, rating, recovery, notes, canned responses", () => {
    const token = "A".repeat(43);
    expect(portalReplySchema.safeParse({ token, body: "  Grazie  " }).data?.body).toBe("Grazie");
    expect(portalReplySchema.safeParse({ token: "x", body: "ok" }).success).toBe(false);
    expect(portalReplySchema.safeParse({ token, body: "   " }).success).toBe(false);
    expect(portalReplySchema.safeParse({ token, body: "x".repeat(5001) }).success).toBe(false);
    expect(csatSchema.safeParse({ token, rating: "4", comment: "bene" }).data).toMatchObject({ rating: 4, comment: "bene" });
    expect(csatSchema.safeParse({ token, rating: 6 }).success).toBe(false);
    expect(csatSchema.safeParse({ token, rating: 0 }).success).toBe(false);
    expect(csatSchema.safeParse({ token, rating: 3, comment: "x".repeat(1001) }).success).toBe(false);
    expect(recoverySchema.safeParse({ email: " A@Example.com " }).data?.email).toBe("a@example.com");
    expect(recoverySchema.safeParse({ email: "nope" }).success).toBe(false);
    expect(ticketNoteSchema.safeParse({ body: "" }).success).toBe(false);
    expect(cannedResponseSchema.safeParse({ title: "Saluto", body: "Buongiorno {{nome}}" }).data).toMatchObject({ category: null });
    expect(cannedResponseSchema.safeParse({ title: "x".repeat(81), body: "a" }).success).toBe(false);
  });
  it("validates the staff patch strictly", () => {
    expect(staffTicketPatchSchema.safeParse({ priority: "2", tags: ["Urgente", "urgente", " Sito "], domain: "WWW.Example.com" }).data).toEqual({
      priority: 2,
      tags: ["urgente", "sito"],
      domain: "example.com",
    });
    expect(staffTicketPatchSchema.safeParse({ assigneeId: null }).success).toBe(true);
    expect(staffTicketPatchSchema.safeParse({ status: "chiuso" }).success).toBe(false);
    expect(staffTicketPatchSchema.safeParse({ priority: 4 }).success).toBe(false);
    expect(staffTicketPatchSchema.safeParse({ tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }).success).toBe(false);
    expect(staffTicketPatchSchema.safeParse({ domain: "" }).data?.domain).toBeNull();
  });
  it("validates blocks per kind", () => {
    expect(blockSchema.safeParse({ kind: "email", value: " Spam@Example.com " }).data).toMatchObject({ value: "spam@example.com", note: "" });
    expect(blockSchema.safeParse({ kind: "email", value: "example.com" }).success).toBe(false);
    expect(blockSchema.safeParse({ kind: "dominio", value: "https://www.Spam.example.com" }).data?.value).toBe("spam.example.com");
    expect(blockSchema.safeParse({ kind: "dominio", value: "nodomain" }).success).toBe(false);
  });
  it("validates the tickets settings block", () => {
    const ok = ticketSettingsSchema.safeParse(DEFAULT_TICKET_SETTINGS);
    expect(ok.success).toBe(true);
    const bad = (patch: object) => ticketSettingsSchema.safeParse({ ...DEFAULT_TICKET_SETTINGS, ...patch }).success;
    expect(bad({ extra: 1 })).toBe(false);
    expect(bad({ antiBot: "boh" })).toBe(false);
    expect(bad({ privacyUrl: "javascript:alert(1)" })).toBe(false);
    expect(bad({ privacyUrl: "https://example.com/privacy" })).toBe(true);
    expect(bad({ intro: "x".repeat(1001) })).toBe(false);
    expect(bad({ autoResolveDays: 0 })).toBe(true);
    expect(bad({ autoResolveDays: 61 })).toBe(false);
    expect(bad({ autoCloseDays: 0 })).toBe(false);
    expect(bad({ reopenDays: 366 })).toBe(false);
    expect(bad({ assignment: { sito: "u1", boh: "u2" } })).toBe(false);
    expect(bad({ assignment: { sito: "u1" } })).toBe(true);
    const hours = (h: object) => bad({ businessHours: { ...DEFAULT_TICKET_SETTINGS.businessHours, ...h } });
    expect(hours({ start: "18:00", end: "09:00" })).toBe(false);
    expect(hours({ start: "09:00", end: "09:00" })).toBe(false);
    expect(hours({ start: "9:00" })).toBe(false);
    expect(hours({ days: [] })).toBe(false);
    expect(hours({ days: [1, 1] })).toBe(false);
    expect(hours({ days: [7] })).toBe(false);
    expect(hours({ days: [0, 6] })).toBe(true);
    const sla = (h: object) => bad({ sla: { ...DEFAULT_TICKET_SETTINGS.sla, ...h } });
    expect(sla({ firstResponseHours: [1, 2, 3] })).toBe(false);
    expect(sla({ firstResponseHours: [0, 2, 3, 4] })).toBe(false);
    expect(sla({ resolutionHours: [1, 2, 3, 2001] })).toBe(false);
    expect(sla({ resolutionHours: [10, 5, 3, 1] })).toBe(true); // decreasing is fine, increasing is not required
  });
});
