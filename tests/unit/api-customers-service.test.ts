import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { customer, service } from "@/db/schema";
import { ApiError, toApiError } from "@/server/api/errors";
import { decodeCursor, encodeCursor, limitParam, pageOf } from "@/server/api/pagination";
import { createCustomer, listCustomersPage, updateCustomer } from "@/server/customers";
import { cancelService, createService, markServiceRenewed, reactivateService, updateService } from "@/server/services";
import { createTestDb } from "../helpers/db";

const T0 = new Date("2026-12-01T10:00:00Z");
const T1 = new Date("2026-12-02T10:00:00Z");

afterEach(() => vi.restoreAllMocks());

describe("updateCustomer: change made by a service account", () => {
  const setup = () => {
    const db = createTestDb();
    const c = createCustomer(db, { name: "Mario", email: "mario@x.it", phone: "3331112222" }, T0);
    return { db, c, flag: () => db.select().from(customer).where(eq(customer.id, c.id)).get()!.contactChangedByServiceAt };
  };
  const input = (o: Record<string, unknown>) => ({ name: "Mario", email: "mario@x.it", phone: "3331112222", ...o });

  it("sets the flag when email or phone change, only for a service account", () => {
    const { db, c, flag } = setup();
    updateCustomer(db, c.id, input({ email: "nuova@x.it" }), T1); // a person
    expect(flag()).toBeNull();
    updateCustomer(db, c.id, input({ email: "altra@x.it" }), T1, { byServiceAccount: true });
    expect(flag()).toEqual(T1);
  });

  it("does not set it when nothing that reaches the customer changed; a person never clears it", () => {
    const { db, c, flag } = setup();
    updateCustomer(db, c.id, input({ name: "Mario R." }), T1, { byServiceAccount: true });
    expect(flag()).toBeNull();
    updateCustomer(db, c.id, input({ phone: "3339990000" }), T1, { byServiceAccount: true });
    expect(flag()).toEqual(T1);
    updateCustomer(db, c.id, input({ phone: "3339990000", name: "Altro" }), new Date("2026-12-03T10:00:00Z"));
    expect(flag()).toEqual(T1);
  });

  it("check runs on the stored row inside the write: a throwing check writes nothing", () => {
    const { db, c } = setup();
    expect(() =>
      updateCustomer(db, c.id, input({ name: "Cambiato" }), T1, {
        check: (stored) => {
          expect(stored.name).toBe("Mario");
          throw new Error("stop");
        },
      }),
    ).toThrow("stop");
    expect(db.select().from(customer).where(eq(customer.id, c.id)).get()!.name).toBe("Mario");
  });
});

describe("listCustomersPage", () => {
  it("keyset pages newest first, ties on the same instant ordered by id, no gaps", () => {
    const db = createTestDb();
    const ids = [0, 0, 0, 1, 2].map((s, i) => createCustomer(db, { name: `C${i}`, email: `c${i}@x.it` }, new Date(T0.getTime() + s * 1000)).id);
    const got: string[] = [];
    let after: { createdAt: number; id: string } | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const { rows, hasMore } = listCustomersPage(db, { limit: 2, after });
      got.push(...rows.map((r) => r.id));
      if (!hasMore) break;
      const last = rows[rows.length - 1];
      after = { createdAt: last.createdAt.getTime(), id: last.id };
    }
    expect(got).toHaveLength(5);
    expect(new Set(got)).toEqual(new Set(ids));
    expect(got.slice(0, 2)).toEqual([ids[4], ids[3]]);
  });
});

describe("service writes with a check", () => {
  const setup = () => {
    const db = createTestDb();
    const c = createCustomer(db, { name: "Mario", email: "mario@x.it" }, T0);
    const s = createService(db, c.id, { kind: "hosting", description: "H", priceCents: 100, period: "annuale", nextRenewalAt: "2027-01-01" }, "u1", T0);
    return { db, s };
  };
  const boom = () => {
    throw new Error("stop");
  };

  it("a throwing check leaves update, renew, cancel and reactivate unwritten", () => {
    const { db, s } = setup();
    expect(() => updateService(db, s.id, { kind: "hosting", description: "X", priceCents: 1, period: "annuale", nextRenewalAt: "2027-01-01" }, T1, boom)).toThrow("stop");
    expect(() => markServiceRenewed(db, s.id, "u1", T1, undefined, { check: boom })).toThrow("stop");
    expect(() => cancelService(db, s.id, T1, { check: boom })).toThrow("stop");
    cancelService(db, s.id, T1);
    expect(() => reactivateService(db, s.id, T1, boom)).toThrow("stop");
    const after = db.select().from(service).all()[0];
    expect(after).toMatchObject({ description: "H", nextRenewalAt: "2027-01-01", cancelledAt: T1 });
  });
});

describe("API helpers", () => {
  it("a ZodError thrown by a service is a 422 validation_failed, not a 500", () => {
    const r = z.object({ email: z.string().email("Email non valida") }).safeParse({ email: "x" });
    if (r.success) throw new Error("unreachable");
    const e = toApiError(r.error);
    expect([e.status, e.code, e.fields]).toEqual([422, "validation_failed", { email: "Email non valida" }]);
  });

  it("cursors round-trip and anything else is 400 invalid_cursor", () => {
    const schema = z.object({ c: z.number(), i: z.string() });
    expect(decodeCursor(encodeCursor({ c: 5, i: "x" }), schema)).toEqual({ c: 5, i: "x" });
    for (const bad of ["!!!", encodeCursor("text"), encodeCursor({ c: "no", i: 1 }), Buffer.from("{broken").toString("base64url")]) {
      expect(() => decodeCursor(bad, schema)).toThrow(ApiError);
      try {
        decodeCursor(bad, schema);
      } catch (e) {
        expect([(e as ApiError).status, (e as ApiError).code]).toEqual([400, "invalid_cursor"]);
      }
    }
  });

  it("limit defaults to 50, accepts strings and numbers, caps at 100; pageOf is the list envelope", () => {
    expect(limitParam.parse(undefined)).toBe(50);
    expect(limitParam.parse("7")).toBe(7);
    expect(limitParam.parse(100)).toBe(100);
    for (const bad of ["0", "101", "x", "2.5", ""]) expect(limitParam.safeParse(bad).success, bad).toBe(false);
    expect(pageOf(z.string()).parse({ items: ["a"], nextCursor: null })).toEqual({ items: ["a"], nextCursor: null });
  });
});
