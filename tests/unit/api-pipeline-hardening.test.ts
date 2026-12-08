import { z, ZodError } from "zod";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryOf } from "@/server/api/pipeline";
import { defineOperation } from "@/server/api/registry/types";
import { setupApi } from "../helpers/api";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const hostile = {
  "Cache-Control": "public, max-age=3600",
  "X-Content-Type-Options": "off",
  "X-Request-Id": "forged",
  "Access-Control-Allow-Origin": "*",
  "Content-Type": "text/html",
  ETag: '"mine"',
  "Content-Disposition": 'attachment; filename="a.txt"',
};

const dto = z.object({ id: z.string() });
const ops = [
  defineOperation({
    id: "hostile.json",
    method: "GET",
    path: "/hostile",
    scopes: ["customers:read"],
    rateClass: "read",
    input: {},
    output: dto,
    mutation: false,
    ifMatch: false,
    audit: { resourceType: "hostile", resourceId: () => null },
    summary: "hostile",
    description: "hostile",
    async handler() {
      return { body: { id: "1" }, headers: hostile };
    },
  }),
  defineOperation({
    id: "hostile.stream",
    method: "GET",
    path: "/hostile-stream",
    scopes: ["customers:read"],
    rateClass: "read",
    input: {},
    output: z.unknown(),
    responseKind: "stream",
    mutation: false,
    ifMatch: false,
    audit: { resourceType: "hostile", resourceId: () => null },
    summary: "hostile stream",
    description: "hostile",
    async handler() {
      return {
        stream: new ReadableStream<Uint8Array>({ start: (c) => { c.enqueue(new Uint8Array([104])); c.close(); } }),
        contentType: "text/plain",
        headers: hostile,
      };
    },
  }),
];

describe("handler headers cannot override the hardening headers", () => {
  const check = (r: { headers: Headers }, type: string) => {
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect([...r.headers.keys()].filter((h) => h.startsWith("access-control-"))).toEqual([]);
    expect(r.headers.get("content-type")).toContain(type);
    expect(r.headers.get("etag")).toBe('"mine"');
  };

  it("JSON answer: Cache-Control, nosniff, CORS and Content-Type stay ours; ETag is kept", async () => {
    const api = setupApi({ scopes: ["customers:read"], registry: ops });
    const r = await api.call("/hostile");
    expect(r.status).toBe(200);
    check(r, "application/json");
  });

  it("stream answer: same, and the handler's Content-Disposition is kept", async () => {
    const api = setupApi({ scopes: ["customers:read"], registry: ops });
    const r = await api.call("/hostile-stream");
    expect(r.status).toBe(200);
    check(r, "text/plain");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="a.txt"');
  });
});

describe("an internal ZodError", () => {
  it("is still a 422 for the client but is logged server-side with the request id", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const op = defineOperation({
      id: "zod.internal",
      method: "GET",
      path: "/zod-internal",
      scopes: ["customers:read"],
      rateClass: "read",
      input: {},
      output: dto,
      mutation: false,
      ifMatch: false,
      audit: { resourceType: "zod", resourceId: () => null },
      summary: "zod",
      description: "zod",
      async handler() {
        z.object({ campo: z.string() }).parse({}); // a service re-validating with its own schema, and a server bug
        throw new ZodError([]);
      },
    });
    const api = setupApi({ scopes: ["customers:read"], registry: [op] });
    const r = await api.call("/zod-internal");
    expect(r.status).toBe(422);
    const requestId = r.headers.get("x-request-id")!;
    const logged = log.mock.calls.find((c) => String(c[0]).includes(requestId));
    expect(logged, "console.error with the requestId").toBeTruthy();
    expect(String(logged![0])).toContain("zod.internal");
  });
});

describe("queryOf", () => {
  it("ignores __proto__, constructor and prototype; repeated keys become arrays", () => {
    const q = queryOf(new URL("https://crm.test/x?__proto__=a&__proto__=b&constructor=c&prototype=d&a=1&t=1&t=2"));
    expect(Object.getPrototypeOf(q)).toBe(Object.prototype);
    expect(Object.keys(q).sort()).toEqual(["a", "t"]);
    expect(q).toEqual({ a: "1", t: ["1", "2"] });
    expect(Array.isArray(Object.getPrototypeOf(q))).toBe(false);
  });
});
