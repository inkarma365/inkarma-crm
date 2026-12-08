import { readdirSync, readFileSync } from "node:fs";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { EventEmitter } from "node:events";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mailRule, mailSubscription } from "@/db/schema";
import { matchRules } from "@/domain/mail/rules";
import { listSubscriptions } from "@/server/mail/subscriptions";
import { outboxSmtp } from "@/server/mail/send/smtp";
import {
  blockSender,
  bulkCleanup,
  confirmUnsubscribe,
  keepSubscription,
  SPAM_REFUSAL,
  unsubscribe,
  unsubscribeInfo,
  type UnsubscribeDeps,
} from "@/server/mail/unsubscribe";
import {
  isPublicAddress,
  oneClickUnsubscribe,
  pinnedHttpsFetch,
  REDIRECTED,
  UNKNOWN_HOST,
  UNREACHABLE,
  UNSAFE_URL,
  type PinnedFetch,
  type PinnedTarget,
} from "@/server/mail/unsubscribe-http";
import { admin, assistant, DAY, NOW, operator, outsider, secretsKey, setup, tempDataDir } from "./mail-drafts-kit";

const dataDir = tempDataDir();

const PUBLIC = "93.184.215.14";
const resolveTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

function recordingFetch(status = 200) {
  const requests: PinnedTarget[] = [];
  const fetch: PinnedFetch = async (target) => {
    requests.push(target);
    return { status };
  };
  return { fetch, requests };
}

describe("SSRF guard", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.255.255.255",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "::ffff:93.184.215.14",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
    "non-un-indirizzo",
    "",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([PUBLIC, "8.8.8.8", "100.128.0.1", "172.32.0.1", "2606:4700::1111", "2a00:1450:4002::200e"])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "http://news.example.com/u",
    "ftp://news.example.com/u",
    "https://user:pass@news.example.com/u",
    "https://news.example.com:8443/u",
    "https://127.0.0.1/u",
    "https://[::1]/u",
    "https://[::ffff:127.0.0.1]/u",
    "https://2130706433/u",
    "https://0x7f.0.0.1/u",
    "non un url",
  ])("refuses the URL %s without any request", async (url) => {
    const { fetch, requests } = recordingFetch();
    await expect(oneClickUnsubscribe(url, { fetch, resolve: resolveTo(PUBLIC) })).rejects.toThrow(UNSAFE_URL);
    expect(requests).toEqual([]);
  });

  it.each([
    [[PUBLIC, "10.0.0.1"]],
    [["192.168.0.2"]],
    [[PUBLIC, "::1"]],
    [["2606:4700::1111", "fd00::1"]],
  ])("refuses a name resolving to %j", async (addresses) => {
    const { fetch, requests } = recordingFetch();
    const run = oneClickUnsubscribe("https://news.example.com/u", { fetch, resolve: resolveTo(...addresses) });
    await expect(run).rejects.toThrow(UNSAFE_URL);
    expect(requests).toEqual([]);
  });

  it("posts the one-click body to the vetted address", async () => {
    const { fetch, requests } = recordingFetch(202);
    await oneClickUnsubscribe("https://news.example.com/u?id=7", { fetch, resolve: resolveTo(PUBLIC) });
    expect(requests[0]).toMatchObject({
      hostname: "news.example.com",
      address: PUBLIC,
      family: 4,
      body: "List-Unsubscribe=One-Click",
      headers: { Host: "news.example.com", "Content-Type": "application/x-www-form-urlencoded" },
    });
    expect(Object.keys(requests[0].headers).join()).not.toMatch(/cookie|authorization|referer/i);
  });

  it("does not follow redirects and reports refusals", async () => {
    const run = (status: number) => {
      const { fetch, requests } = recordingFetch(status);
      return { requests, done: oneClickUnsubscribe("https://news.example.com/u", { fetch, resolve: resolveTo(PUBLIC) }) };
    };
    for (const status of [301, 302, 307, 308]) {
      const { done, requests } = run(status);
      await expect(done).rejects.toThrow(REDIRECTED);
      expect(requests).toHaveLength(1);
    }
    await expect(run(500).done).rejects.toThrow("errore 500");
  });

  it("gives up after the time limit, also while resolving", async () => {
    let aborted = false;
    const hanging: PinnedFetch = ({ signal }) =>
      new Promise(() => signal.addEventListener("abort", () => (aborted = true)));
    const url = "https://news.example.com/u";
    await expect(oneClickUnsubscribe(url, { fetch: hanging, resolve: resolveTo(PUBLIC), timeoutMs: 20 })).rejects.toThrow(
      UNREACHABLE,
    );
    expect(aborted).toBe(true);
    await expect(oneClickUnsubscribe(url, { resolve: () => new Promise(() => {}), timeoutMs: 20 })).rejects.toThrow(UNREACHABLE);
  });

  it("hides network errors", async () => {
    const url = "https://news.example.com/u";
    const failing: PinnedFetch = async () => {
      throw new Error("connect ECONNREFUSED 93.184.215.14:443");
    };
    await expect(oneClickUnsubscribe(url, { fetch: failing, resolve: resolveTo(PUBLIC) })).rejects.toThrow(UNREACHABLE);
    const noName = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(oneClickUnsubscribe(url, { resolve: noName })).rejects.toThrow(UNKNOWN_HOST);
    await expect(oneClickUnsubscribe(url, { resolve: resolveTo() })).rejects.toThrow(UNKNOWN_HOST);
  });

  it("connects only to the vetted address, with the real name for TLS", async () => {
    let options!: RequestOptions;
    let sent = "";
    const request = (given: RequestOptions, onResponse: (res: IncomingMessage) => void) => {
      options = given;
      const req = new EventEmitter() as unknown as ClientRequest;
      req.end = ((body: string) => {
        sent = body;
        onResponse(Object.assign(new EventEmitter(), { statusCode: 200 }) as unknown as IncomingMessage);
        return req;
      }) as ClientRequest["end"];
      return req;
    };
    const result = await oneClickUnsubscribe("https://news.example.com/u?a=1", {
      fetch: pinnedHttpsFetch(request),
      resolve: resolveTo(PUBLIC),
    });
    expect(result).toEqual({ status: 200 });
    expect(sent).toBe("List-Unsubscribe=One-Click");
    expect(options).toMatchObject({ method: "POST", hostname: "news.example.com", servername: "news.example.com", port: 443, path: "/u?a=1" });
    const looked: unknown[][] = [];
    const lookup = options.lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void;
    lookup("news.example.com", {}, (...a) => looked.push(a));
    lookup("news.example.com", { all: true }, (...a) => looked.push(a));
    expect(looked).toEqual([
      [null, PUBLIC, 4],
      [null, [{ address: PUBLIC, family: 4 }]],
    ]);
  });
});

const HEADER = "<mailto:esci@news.example.com?subject=stop>, <https://news.example.com/u/1>";
const LIST = "novita.news.example.com";

function newsletter(extra: Record<string, unknown> = {}) {
  const kit = setup();
  const send = (more: Record<string, unknown> = {}) =>
    kit.message({
      fromName: "Novità",
      fromAddress: "news@news.example.com",
      listId: LIST,
      listUnsubscribe: HEADER,
      listUnsubscribePost: true,
      ...extra,
      ...more,
    });
  const first = send();
  const ref = { accountId: kit.info, key: LIST };
  const row = () => kit.db.select().from(mailSubscription).all();
  return { ...kit, send, first, ref, row };
}

const oneClickOk = (status = 200) => {
  const { fetch, requests } = recordingFetch(status);
  return { deps: { oneClick: { fetch, resolve: resolveTo(PUBLIC) }, now: () => NOW } satisfies UnsubscribeDeps, requests };
};

describe("unsubscribing", () => {
  it("prefers one-click and records who did it", async () => {
    const { db, ref, row } = newsletter();
    const { deps, requests } = oneClickOk();
    expect(unsubscribeInfo(db, operator, ref)).toMatchObject({ method: "one_click", refusal: null, listId: LIST });
    const result = await unsubscribe(db, operator, ref, deps);
    expect(result).toMatchObject({ status: "disiscritta", method: "one_click" });
    expect(requests).toHaveLength(1);
    expect(row()).toMatchObject([{ status: "disiscritta", method: "one_click", actedById: "op", actedAt: NOW, key: LIST }]);
  });

  it("sends the unsubscribe email through the outbox without the one-click header", async () => {
    const { db, ref, row, info } = newsletter({ listUnsubscribePost: false });
    const dir = path.join(dataDir(), "outbox-unsub");
    const result = await unsubscribe(db, operator, ref, { smtp: outboxSmtp(dir), secretsKey, now: () => NOW });
    expect(result).toMatchObject({ status: "in_corso", method: "mailto" });
    const record = JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8"));
    expect(record).toMatchObject({ to: "esci@news.example.com", subject: "stop", text: "unsubscribe", accountId: info });
    expect(record.from).toContain("info@example.com");
    expect(row()[0]).toMatchObject({ status: "in_corso", method: "mailto", actedById: "op" });
  });

  it("opens the page when there is nothing else, then asks whether it was done", async () => {
    const { db, ref, row } = newsletter({ listUnsubscribe: "<https://news.example.com/u/1>", listUnsubscribePost: false });
    const result = await unsubscribe(db, operator, ref);
    expect(result).toMatchObject({ status: "da_confermare", method: "link", openUrl: "https://news.example.com/u/1" });
    confirmUnsubscribe(db, operator, ref, true);
    expect(row()[0]).toMatchObject({ status: "disiscritta", method: "link" });
    expect(() => confirmUnsubscribe(db, operator, ref, false)).toThrow("da confermare");
  });

  it("records a failure and offers the page", async () => {
    const { db, ref, row } = newsletter();
    const result = await unsubscribe(db, operator, ref, oneClickOk(302).deps);
    expect(result).toMatchObject({ status: "errore", message: REDIRECTED, openUrl: "https://news.example.com/u/1" });
    expect(row()[0]).toMatchObject({ status: "errore", error: REDIRECTED });
  });

  it("is only for a person with access to the mailbox", async () => {
    const { db, ref, row } = newsletter();
    const { deps, requests } = oneClickOk();
    await expect(unsubscribe(db, assistant, ref, deps)).rejects.toThrow("Operazione non consentita");
    await expect(unsubscribe(db, outsider, ref, deps)).rejects.toThrow("Casella non trovata");
    await expect(unsubscribe(db, operator, { ...ref, key: "altra.lista" }, deps)).rejects.toThrow("Iscrizione non trovata");
    expect(requests).toEqual([]);
    expect(row()).toEqual([]);
  });

  it.each([
    ["marked as spam", { category: "spam" }],
    ["marked as phishing", { category: "phishing" }],
    ["judged spam by the assistant", { triage: { isSpam: true, isPhishing: false }, triageSource: "ai" }],
    ["in the junk folder", { folder: "junk" }],
    ["with a broken signature", { auth: { spf: "pass", dkim: "fail", dmarc: "fail" } }],
  ])("refuses a sender %s", async (_label, extra) => {
    const { db, ref } = newsletter(extra);
    const { deps, requests } = oneClickOk();
    expect(unsubscribeInfo(db, operator, ref).refusal).toBe(SPAM_REFUSAL);
    await expect(unsubscribe(db, operator, ref, deps)).rejects.toThrow(SPAM_REFUSAL);
    await expect(unsubscribe(db, operator, { ...ref, method: "mailto" }, deps)).rejects.toThrow(SPAM_REFUSAL);
    expect(requests).toEqual([]);
  });

  it("trusts a person over the assistant's spam verdict", () => {
    const { db, ref } = newsletter({ triage: { isSpam: true }, triageSource: "utente", category: "newsletter" });
    expect(unsubscribeInfo(db, operator, ref).refusal).toBeNull();
  });
});

describe("keep, block, clean up", () => {
  it("blocks with a first rule for that list, once; keeping lifts it", () => {
    const { db, ref, row } = newsletter();
    blockSender(db, operator, ref, { now: NOW });
    blockSender(db, operator, ref, { now: NOW });
    const rules = db.select().from(mailRule).all();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      accountId: ref.accountId,
      origin: "blocco",
      conditions: { listId: LIST },
      actions: { moveTo: "trash", markRead: true, skipAi: true, noAutoDraft: true },
    });
    const incoming = { accountId: ref.accountId, fromAddress: "x@y.example", to: [], subject: "", listId: LIST };
    expect(matchRules(rules, incoming).actions.moveTo).toBe("trash");
    expect(row()[0].status).toBe("bloccata");
    keepSubscription(db, operator, ref);
    expect(db.select().from(mailRule).all()).toEqual([]);
    expect(row()).toMatchObject([{ status: "tenuta" }]);
  });

  it("blocks by address when there is no List-Id", () => {
    const { db, info } = newsletter({ listId: null });
    blockSender(db, operator, { accountId: info, key: "from:news@news.example.com" });
    expect(db.select().from(mailRule).get()?.conditions).toEqual({ fromAddress: "news@news.example.com" });
  });

  it("archives or bins what that list sent to that mailbox, never deleting from the bin", async () => {
    const { db, ref, first, send, message, support } = newsletter();
    const archived = send({ folder: "archive" });
    const binned = send({ folder: "trash" });
    message({ listId: "altra.lista" });
    message({ accountId: support, listId: LIST });
    const calls: [string, string[]][] = [];
    const run = (name: string) => async (_db: unknown, _user: unknown, ids: string[]) => {
      calls.push([name, [...ids].sort()]);
      return { ok: ids, failed: [] };
    };
    const actions = { archive: run("archive"), trash: run("trash"), markRead: run("read"), moveTo: run("move") };
    await bulkCleanup(db, operator, { ...ref, action: "archive" }, { actions });
    await bulkCleanup(db, operator, { ...ref, action: "trash" }, { actions });
    expect(calls).toEqual([
      ["archive", [first]],
      ["trash", [first, archived].sort()],
    ]);
    expect(calls.flatMap((c) => c[1])).not.toContain(binned);
    await expect(bulkCleanup(db, outsider, { ...ref, action: "trash" }, { actions })).rejects.toThrow("Casella non trovata");
    await expect(bulkCleanup(db, admin, { ...ref, action: "delete" as never }, { actions })).rejects.toThrow("non valida");
  });
});

describe("the list of subscriptions", () => {
  const list = (kit: ReturnType<typeof newsletter>, filters = {}, now = NOW, user = operator) =>
    listSubscriptions(kit.db, user, filters, { now });

  it("joins the numbers with what was done, suggestions first", () => {
    const kit = newsletter();
    for (let i = 0; i < 3; i++) kit.send();
    for (let i = 0; i < 6; i++) kit.send({ listId: "letta.example.com", seen: true, listUnsubscribePost: false });
    kit.send({ accountId: kit.support, listId: "altrove.example.com" });
    const { items, summary } = list(kit);
    expect(summary).toEqual({ senders: 2, emails90: 10, neverOpened: 1 });
    expect(items.map((i) => [i.key, i.count90, i.suggested])).toEqual([
      [LIST, 4, true],
      ["letta.example.com", 6, false],
    ]);
    expect(items[0]).toMatchObject({
      accountId: kit.info,
      name: "Novità",
      count30: 4,
      readRate: 0,
      status: "attiva",
      method: "one_click",
      refusal: null,
      mailto: { to: "esci@news.example.com", subject: "stop", body: "unsubscribe" },
    });
    expect(items[1]).toMatchObject({ readRate: 1, method: "mailto" });
    expect(list(kit, { suggestedOnly: true }).items.map((i) => i.key)).toEqual([LIST]);
    expect(list(kit, {}, NOW, admin).summary.senders).toBe(3);
    expect(list(kit, { accountId: kit.support }, NOW, admin).summary).toMatchObject({ senders: 1, emails90: 1 });
    expect(list(kit, { accountId: kit.support }).items).toEqual([]);
    expect(list(kit, {}, NOW, outsider)).toEqual({ items: [], summary: { senders: 0, emails90: 0, neverOpened: 0 } });
  });

  it("stops suggesting a kept sender and explains a refusal", () => {
    const kit = newsletter();
    for (let i = 0; i < 3; i++) kit.send();
    keepSubscription(kit.db, operator, kit.ref, { now: NOW });
    expect(list(kit).items[0]).toMatchObject({ status: "tenuta", suggested: false, actedById: "op" });
    expect(list(kit, { status: "attiva" }).items).toEqual([]);
    kit.send({ category: "spam", receivedAt: NOW });
    expect(list(kit).items[0].refusal).toBe(SPAM_REFUSAL);
  });

  it("notices a list still writing a week after the unsubscribe", async () => {
    const kit = newsletter();
    await unsubscribe(kit.db, operator, kit.ref, oneClickOk().deps);
    kit.send({ receivedAt: new Date(NOW.getTime() + 6 * DAY) });
    expect(list(kit, {}, new Date(NOW.getTime() + 6 * DAY)).items[0].seenAfterAt).toBeNull();
    const late = new Date(NOW.getTime() + 8 * DAY);
    kit.send({ receivedAt: late });
    expect(list(kit, {}, late).items[0]).toMatchObject({ status: "disiscritta", seenAfterAt: late });
    expect(kit.row()[0].seenAfterAt).toEqual(late);
  });

  it("keeps showing a sender dealt with that went quiet", () => {
    const kit = newsletter();
    blockSender(kit.db, operator, kit.ref, { now: NOW });
    const { items, summary } = list(kit, {}, new Date(NOW.getTime() + 200 * DAY));
    expect(items).toMatchObject([{ key: LIST, status: "bloccata", count90: 0, lastReceivedAt: null, name: "Novità" }]);
    expect(summary.senders).toBe(0);
  });
});
