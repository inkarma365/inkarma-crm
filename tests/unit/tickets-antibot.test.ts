import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { pushSubscription, ticketBlock, ticketRate } from "@/db/schema";
import { decodePowPayload, encodePowPayload, POW_TTL_MS } from "@/domain/tickets/pow";
import { sha256 as jsSha256 } from "@/lib/sha256";
import { solvePow } from "@/components/tickets/public/pow-solver";
import { updateSettings } from "@/server/settings";
import {
  AUTO_MAIL_LIMITS,
  checkEmailDomain,
  clearDnsCache,
  count,
  currentPowBits,
  DAY,
  emailBucket,
  hit,
  HOUR,
  ipBucket,
  ipHash,
  isBlocked,
  issueChallenge,
  loadTooHigh,
  purgeAntibot,
  recordSubmission,
  takeAutoMailSlot,
  takeSlot,
  ticketSecret,
  verifyChallenge,
  type DnsResolver,
} from "@/server/tickets/antibot";
import { NOW, ticketDb } from "./tickets-kit";
import { LATER, sha, solved } from "./tickets-public-kit";

const at = (ms: number) => new Date(NOW.getTime() + ms);

describe("proof-of-work challenge", () => {
  it("accepts a solved challenge once it is old enough", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    expect(verifyChallenge(db, challenge, nonce, LATER)).toEqual({ ok: true });
  });

  it("refuses a form sent less than 3 seconds after the challenge was issued", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    expect(verifyChallenge(db, challenge, nonce, at(2999))).toEqual({ ok: false, reason: "troppo_presto" });
    // refused attempts do not burn the challenge
    expect(verifyChallenge(db, challenge, nonce, at(3000))).toEqual({ ok: true });
  });

  it("expires after 2 hours", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    expect(verifyChallenge(db, challenge, nonce, at(POW_TTL_MS))).toEqual({ ok: false, reason: "scaduta" });
    expect(verifyChallenge(db, challenge, nonce, at(POW_TTL_MS - 1000))).toEqual({ ok: true });
  });

  it("is single use: the second verification of the same challenge fails (also from another process)", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    expect(verifyChallenge(db, challenge, nonce, LATER).ok).toBe(true);
    expect(verifyChallenge(db, challenge, nonce, LATER)).toEqual({ ok: false, reason: "gia_usata" });
  });

  it("refuses a wrong nonce, and leaves the challenge usable", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    const wrong = String(Number(nonce) + 1);
    expect(verifyChallenge(db, challenge, wrong, LATER)).toEqual({ ok: false, reason: "soluzione" });
    expect(verifyChallenge(db, challenge, "abc", LATER)).toEqual({ ok: false, reason: "soluzione" });
    expect(verifyChallenge(db, challenge, nonce, LATER).ok).toBe(true);
  });

  it("refuses a tampered or forged challenge", async () => {
    const db = ticketDb();
    const { challenge, nonce } = await solved(db);
    const [payload, sig] = challenge.split(".");
    const p = decodePowPayload(payload)!;
    // lowering the difficulty invalidates the signature
    const easy = encodePowPayload({ ...p, bits: 1 });
    expect(verifyChallenge(db, `${easy}.${sig}`, "0", LATER)).toEqual({ ok: false, reason: "invalida" });
    expect(verifyChallenge(db, `${payload}.${sig.slice(0, -2)}AA`, nonce, LATER)).toEqual({ ok: false, reason: "invalida" });
    expect(verifyChallenge(db, "garbage", nonce, LATER)).toEqual({ ok: false, reason: "invalida" });
    expect(verifyChallenge(db, "", nonce, LATER)).toEqual({ ok: false, reason: "invalida" });
    expect(verifyChallenge(db, `${payload}.${sig}.x`, nonce, LATER)).toEqual({ ok: false, reason: "invalida" });
    expect(verifyChallenge(db, `${payload}.`, nonce, LATER)).toEqual({ ok: false, reason: "invalida" });
  });

  it("uses 17 bits (normale) or 19 (alta), +3 under load, and refuses less than the current minimum", async () => {
    const db = ticketDb();
    expect(issueChallenge(db, NOW).bits).toBe(17);
    updateSettings(db, { tickets: { antiBot: "alta" } }, NOW);
    expect(issueChallenge(db, NOW).bits).toBe(19);
    updateSettings(db, { tickets: { antiBot: "normale" } }, NOW);
    for (let i = 0; i < 31; i++) recordSubmission(db, NOW);
    expect(currentPowBits(db, NOW)).toBe(20);
    expect(issueChallenge(db, NOW).bits).toBe(20);
    // 30 submissions are still normal load
    const calm = ticketDb();
    for (let i = 0; i < 30; i++) recordSubmission(calm, NOW);
    expect(currentPowBits(calm, NOW)).toBe(17);
    // a challenge issued before the level went up is no longer enough
    const { challenge, nonce } = await solved(calm);
    updateSettings(calm, { tickets: { antiBot: "alta" } }, NOW);
    expect(verifyChallenge(calm, challenge, nonce, LATER)).toEqual({ ok: false, reason: "difficolta" });
  });

  it("each challenge has its own id and salt", () => {
    const db = ticketDb();
    const a = issueChallenge(db, NOW);
    const b = issueChallenge(db, NOW);
    expect(a.salt).not.toBe(b.salt);
    expect(a.challenge).not.toBe(b.challenge);
    expect(a.exp - a.iat).toBe(POW_TTL_MS);
  });

  it("derives its key from BETTER_AUTH_SECRET and refuses to run in production without it", () => {
    expect(ticketSecret({ BETTER_AUTH_SECRET: "  s3cret " })).toBe("s3cret");
    expect(ticketSecret({ NODE_ENV: "test" })).toBeTruthy();
    expect(() => ticketSecret({ NODE_ENV: "production" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("the browser solver finds a valid nonce with the JS sha256 and can be aborted", async () => {
    const salt = "abcdefgh-salt";
    const nonce = await solvePow({ salt, bits: 12, sha256: jsSha256, chunk: 500, yieldToUi: async () => {} });
    expect(nonce).toMatch(/^\d+$/);
    expect(Buffer.from(sha(`${salt}:${nonce}`))[0]).toBe(0); // 12 bits: first byte zero
    expect(Buffer.from(jsSha256(`${salt}:${nonce}`)).equals(Buffer.from(sha(`${salt}:${nonce}`)))).toBe(true);
    const ctl = new AbortController();
    ctl.abort();
    expect(await solvePow({ salt, bits: 40, sha256: jsSha256, signal: ctl.signal })).toBeNull();
  });
});

describe("rate limits", () => {
  it("counts events in a window", () => {
    const db = ticketDb();
    hit(db, "b", at(-2 * HOUR));
    hit(db, "b", at(-30 * 60_000));
    hit(db, "b", NOW);
    hit(db, "other", NOW);
    expect(count(db, "b", HOUR, NOW)).toBe(2);
    expect(count(db, "b", 3 * HOUR, NOW)).toBe(3);
    expect(count(db, "b", HOUR, at(2 * HOUR))).toBe(0);
  });

  it("takeSlot records only when every limit has room", () => {
    const db = ticketDb();
    const limits = [{ windowMs: 10 * 60_000, max: 3 }, { windowMs: DAY, max: 4 }];
    expect([1, 2, 3].map(() => takeSlot(db, "x", limits, NOW))).toEqual([true, true, true]);
    expect(takeSlot(db, "x", limits, NOW)).toBe(false);
    expect(count(db, "x", DAY, NOW)).toBe(3); // a refusal records nothing
    // 11 minutes later the short window has room, the daily one allows one more
    expect(takeSlot(db, "x", limits, at(11 * 60_000))).toBe(true);
    expect(takeSlot(db, "x", limits, at(12 * 60_000))).toBe(false);
    // a different bucket is independent
    expect(takeSlot(db, "y", limits, NOW)).toBe(true);
  });

  it("buckets hash the IP and the email: no clear data, case-insensitive email", () => {
    const b = ipBucket("submit", "203.0.113.7");
    expect(b).not.toContain("203.0.113.7");
    expect(b).toBe(ipBucket("submit", "203.0.113.7"));
    expect(b).not.toBe(ipBucket("submit", "203.0.113.8"));
    expect(b).not.toBe(ipBucket("recovery", "203.0.113.7"));
    const e = emailBucket("submit", "Cliente@Example.com");
    expect(e).toBe(emailBucket("submit", " cliente@example.com "));
    expect(e).not.toContain("cliente");
    expect(ipHash("203.0.113.7")).toHaveLength(32);
    expect(ipHash("203.0.113.7")).not.toContain("203");
  });

  it("limits automatic emails to one address: 3 an hour, 10 a day", () => {
    expect(AUTO_MAIL_LIMITS).toHaveLength(2);
    const db = ticketDb();
    const a = "cliente@example.com";
    expect([1, 2, 3].map(() => takeAutoMailSlot(db, a, NOW))).toEqual([true, true, true]);
    expect(takeAutoMailSlot(db, a.toUpperCase(), NOW)).toBe(false);
    expect(takeAutoMailSlot(db, "altro@example.com", NOW)).toBe(true);
    // the hourly window reopens, the daily total of 10 does not
    let n = 3;
    for (let h = 1; n < 10; h++) {
      for (let i = 0; i < 3 && n < 10; i++, n++) expect(takeAutoMailSlot(db, a, at(h * 61 * 60_000))).toBe(true);
    }
    expect(takeAutoMailSlot(db, a, at(10 * HOUR))).toBe(false);
    expect(takeAutoMailSlot(db, a, at(25 * HOUR))).toBe(true);
  });

  it("the worker cleanup removes old events and spent challenges", async () => {
    const db = ticketDb();
    hit(db, "old", at(-3 * DAY));
    hit(db, "new", NOW);
    const { challenge, nonce } = await solved(db);
    verifyChallenge(db, challenge, nonce, LATER);
    purgeAntibot(db, at(3 * HOUR));
    expect(db.select().from(ticketRate).all().map((r) => r.bucket)).toEqual(["new"]);
    const { challenge: c2, nonce: n2 } = await solved(db);
    verifyChallenge(db, c2, n2, LATER);
    purgeAntibot(db, at(10 * HOUR)); // challenges expired: rows go away
    expect(verifyChallenge(db, c2, n2, at(POW_TTL_MS - 1000)).ok).toBe(true);
  });
});

describe("load alarm", () => {
  it("closes the form above 100 submissions an hour and warns the administrators once an hour", async () => {
    const db = ticketDb();
    db.insert(pushSubscription).values({ id: "s1", userId: "admin", endpoint: "https://push.example.com/1", p256dh: "p", auth: "a", createdAt: NOW }).run();
    const send = vi.fn(async () => "ok" as const);
    for (let i = 0; i < 100; i++) recordSubmission(db, NOW);
    expect(loadTooHigh(db, NOW, { sendPush: send })).toBe(false);
    recordSubmission(db, NOW);
    expect(loadTooHigh(db, NOW, { sendPush: send })).toBe(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(loadTooHigh(db, at(5 * 60_000), { sendPush: send })).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(send).toHaveBeenCalledTimes(1);
    // an hour later, with the load still high, one more warning
    for (let i = 0; i < 101; i++) recordSubmission(db, at(HOUR + 1000));
    expect(loadTooHigh(db, at(HOUR + 2000), { sendPush: send })).toBe(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });
});

describe("email domain check", () => {
  const resolver = (over: Partial<Record<keyof DnsResolver, unknown>>): DnsResolver => ({
    resolveMx: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ENODATA" }); }),
    resolve4: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ENODATA" }); }),
    resolve6: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ENODATA" }); }),
    ...over,
  } as unknown as DnsResolver);
  const noData = () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" }));

  it("accepts a domain with an MX record, or else an A/AAAA record", async () => {
    clearDnsCache();
    expect(await checkEmailDomain("a@mx-ok.test", resolver({ resolveMx: async () => [{ exchange: "mx.mx-ok.test", priority: 1 }] }))).toBe(true);
    expect(await checkEmailDomain("a@a-only.test", resolver({ resolve4: async () => ["192.0.2.1"] }))).toBe(true);
    expect(await checkEmailDomain("a@aaaa-only.test", resolver({ resolve6: async () => ["2001:db8::1"] }))).toBe(true);
  });

  it("refuses a domain with nothing, or with a null MX", async () => {
    clearDnsCache();
    expect(await checkEmailDomain("a@nothing.test", resolver({ resolveMx: noData, resolve4: noData, resolve6: noData }))).toBe(false);
    expect(await checkEmailDomain("a@nullmx.test", resolver({ resolveMx: async () => [{ exchange: ".", priority: 0 }], resolve4: async () => ["192.0.2.1"] }))).toBe(false);
    expect(await checkEmailDomain("not-an-email", resolver({}))).toBe(false);
    expect(await checkEmailDomain("a@", resolver({}))).toBe(false);
  });

  it("accepts the address when the lookup itself fails (timeout, refused)", async () => {
    clearDnsCache();
    const refused = () => Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" }));
    expect(await checkEmailDomain("a@down.test", resolver({ resolveMx: refused }))).toBe(true);
    expect(await checkEmailDomain("a@down2.test", resolver({ resolveMx: noData, resolve4: refused }))).toBe(true);
    vi.useFakeTimers();
    try {
      const hang = () => new Promise<never>(() => {});
      const p = checkEmailDomain("a@slow.test", resolver({ resolveMx: hang }));
      await vi.advanceTimersByTimeAsync(3100);
      expect(await p).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("caches the answer for an hour", async () => {
    clearDnsCache();
    const mx = vi.fn(async () => [{ exchange: "mx.cache.test", priority: 1 }]);
    const r = resolver({ resolveMx: mx });
    expect(await checkEmailDomain("a@cache.test", r, NOW)).toBe(true);
    expect(await checkEmailDomain("b@CACHE.test", r, at(59 * 60_000))).toBe(true);
    expect(mx).toHaveBeenCalledTimes(1);
    expect(await checkEmailDomain("a@cache.test", r, at(61 * 60_000))).toBe(true);
    expect(mx).toHaveBeenCalledTimes(2);
  });

  it("TICKET_DNS=fake: example domains pass, *.invalid fails, no network", async () => {
    clearDnsCache();
    const env = { TICKET_DNS: "fake" };
    expect(await checkEmailDomain("a@example.com", undefined, NOW, env)).toBe(true);
    expect(await checkEmailDomain("a@example.org", undefined, NOW, env)).toBe(true);
    expect(await checkEmailDomain("a@example.net", undefined, NOW, env)).toBe(true);
    expect(await checkEmailDomain("a@nope.invalid", undefined, NOW, env)).toBe(false);
    expect(await checkEmailDomain("a@invalid", undefined, NOW, env)).toBe(false);
  });
});

describe("blocked senders", () => {
  it("blocks an address, a domain and its subdomains, case-insensitively", () => {
    const db = ticketDb();
    db.insert(ticketBlock).values([
      { id: randomUUID(), kind: "email", value: "spammer@example.com", note: "", createdAt: NOW },
      { id: randomUUID(), kind: "dominio", value: "bad.example.org", note: "", createdAt: NOW },
    ]).run();
    expect(isBlocked(db, "Spammer@Example.com")).toBe(true);
    expect(isBlocked(db, "other@example.com")).toBe(false);
    expect(isBlocked(db, "x@bad.example.org")).toBe(true);
    expect(isBlocked(db, "x@mail.bad.example.org")).toBe(true);
    expect(isBlocked(db, "x@example.org")).toBe(false);
    expect(isBlocked(db, "x@notbad.example.org")).toBe(false);
    expect(isBlocked(db, "not-an-email")).toBe(false);
  });
});
