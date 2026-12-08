import { z } from "zod";
import { notFound } from "@/server/api/errors";
import { defineOperation, type ApiOperation } from "@/server/api/registry/types";

/**
 * Operations that exist only in tests, to exercise every branch of the pipeline (mutations, If-Match,
 * quota, batch cost, any-of and function scopes, streams, raw bodies) while the real registry is
 * still being filled. Pass them as `registry` to `handleHttp` / `api.call`.
 */
export const fakeState = { writes: 0, boomCalls: 0, revalidated: [] as string[] };

const dto = z.object({ id: z.string(), name: z.string() });

export const fakeOps: ApiOperation[] = [
  defineOperation({
    id: "fake.read",
    method: "GET",
    path: "/fake/{id}",
    scopes: ["customers:read"],
    rateClass: "read",
    input: { params: z.strictObject({ id: z.string() }) },
    output: dto,
    mutation: false,
    ifMatch: false,
    etag: true,
    audit: { resourceType: "fake", resourceId: (i) => i.params.id },
    summary: "fake read",
    description: "fake",
    async handler(_ctx, input) {
      // `secret` is not in the output schema: the pipeline must strip it
      return { body: { id: input.params.id, name: "n", secret: "leak" } as { id: string; name: string } };
    },
  }),
  defineOperation({
    id: "fake.create",
    method: "POST",
    path: "/fake",
    scopes: ["customers:write"],
    rateClass: "write",
    input: { body: z.strictObject({ name: z.string().min(1) }) },
    output: dto,
    successStatus: 201,
    mutation: true,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: (_i, o) => o?.id ?? null },
    summary: "fake create",
    description: "fake",
    sample: { body: { name: "n" } },
    async handler(ctx, input) {
      fakeState.writes++;
      ctx.revalidate("/fake");
      return { status: 201, body: { id: `f${fakeState.writes}`, name: input.body.name } };
    },
  }),
  defineOperation({
    id: "fake.patch",
    method: "PATCH",
    path: "/fake/{id}",
    scopes: ["customers:write"],
    rateClass: "write",
    input: { params: z.strictObject({ id: z.string() }), body: z.strictObject({ name: z.string() }) },
    output: dto,
    mutation: true,
    ifMatch: true,
    etag: true,
    audit: { resourceType: "fake", resourceId: (i) => i.params.id },
    summary: "fake patch",
    description: "fake",
    sample: { params: { id: "x1" }, body: { name: "m" } },
    async handler(ctx, input) {
      ctx.assertIfMatch({ id: input.params.id, name: "n" });
      fakeState.writes++;
      return { body: { id: input.params.id, name: input.body.name } };
    },
  }),
  defineOperation({
    id: "fake.dynamic",
    method: "POST",
    path: "/fake-dynamic",
    scopes: (i) => (i.body.contact ? ["customers:write", "customers:contact"] : ["customers:write"]),
    rateClass: "write",
    input: { body: z.strictObject({ contact: z.string().optional() }) },
    output: z.object({ ok: z.boolean() }),
    mutation: true,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake dynamic scopes",
    description: "fake",
    sample: { body: { contact: "a@b.it" } },
    async handler() {
      fakeState.writes++;
      return { body: { ok: true } };
    },
  }),
  defineOperation({
    id: "fake.any",
    method: "GET",
    path: "/fake-any",
    scopes: { anyOf: ["jobs:read", "tasks:read"] },
    rateClass: "read",
    input: {},
    output: z.object({ ok: z.boolean() }),
    mutation: false,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake any-of",
    description: "fake",
    async handler() {
      return { body: { ok: true } };
    },
  }),
  defineOperation({
    id: "fake.batch",
    method: "POST",
    path: "/fake-batch",
    scopes: ["mail:triage"],
    rateClass: "write",
    input: { body: z.strictObject({ ids: z.array(z.string()).max(100) }) },
    output: z.object({ n: z.number() }),
    mutation: true,
    ifMatch: false,
    cost: (i) => i.body.ids.length,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake batch",
    description: "fake",
    sample: { body: { ids: ["a"] } },
    async handler(_ctx, input) {
      return { body: { n: input.body.ids.length } };
    },
  }),
  defineOperation({
    id: "fake.quota",
    method: "POST",
    path: "/fake-quota",
    scopes: ["mail:draft"],
    rateClass: "write",
    input: {},
    output: z.object({ ok: z.boolean() }),
    mutation: true,
    ifMatch: false,
    quota: { bucket: "drafts" },
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake quota",
    description: "fake",
    async handler() {
      fakeState.writes++;
      return { body: { ok: true } };
    },
  }),
  defineOperation({
    id: "fake.download",
    method: "GET",
    path: "/fake-download",
    scopes: ["files:read"],
    rateClass: "read",
    input: {},
    output: z.unknown(),
    responseKind: "stream",
    mutation: false,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake download",
    description: "fake",
    async handler() {
      const bytes = new TextEncoder().encode("hello");
      return {
        stream: new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        }),
        contentType: "text/plain",
        contentLength: bytes.length,
        filename: "caffè.txt",
      };
    },
  }),
  defineOperation({
    id: "fake.upload",
    method: "POST",
    path: "/fake-upload",
    scopes: ["files:write"],
    rateClass: "write",
    input: { query: z.strictObject({ name: z.string() }) },
    bodyKind: "raw",
    maxBodyBytes: 10,
    output: z.object({ size: z.number() }),
    mutation: true,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: (i) => i.query.name },
    summary: "fake upload",
    description: "fake",
    sample: { query: { name: "a.bin" } },
    async handler(_ctx, input) {
      return { body: { size: input.raw?.kind === "raw" ? input.raw.bytes.length : -1 } };
    },
  }),
  defineOperation({
    id: "fake.fail",
    method: "POST",
    path: "/fake-fail",
    scopes: ["customers:write"],
    rateClass: "write",
    input: {},
    output: z.object({}),
    mutation: true,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake deterministic failure",
    description: "fake",
    async handler() {
      fakeState.writes++;
      throw notFound();
    },
  }),
  defineOperation({
    id: "fake.boom",
    method: "GET",
    path: "/fake-boom",
    scopes: [],
    rateClass: "read",
    input: {},
    output: z.object({}),
    mutation: false,
    ifMatch: false,
    audit: { resourceType: "fake", resourceId: () => null },
    summary: "fake boom",
    description: "fake",
    async handler() {
      fakeState.boomCalls++;
      throw new Error("database password is hunter2");
    },
  }),
];
