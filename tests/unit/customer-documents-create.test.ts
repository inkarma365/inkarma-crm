import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createCustomer, customerFormInput } from "@/server/customers";
import { createTestDb } from "../helpers/db";

// "Nuovo cliente" = customerFormInput (what the browser may send) + createCustomer
describe("new customer from the form", () => {
  it("a private customer needs a name and a phone or an email", () => {
    const db = createTestDb();
    expect(() => createCustomer(db, customerFormInput({ kind: "privato", name: "Anna" }))).toThrow(ZodError);
    const c = createCustomer(db, customerFormInput({ kind: "privato", name: "Anna", email: "anna@example.com", addressParts: null }));
    expect(c).toMatchObject({ kind: "privato", name: "Anna", email: "anna@example.com", phone: null });
  });
  it("a company needs its name; unknown fields are ignored", () => {
    const db = createTestDb();
    const err = (() => {
      try {
        createCustomer(db, customerFormInput({ kind: "azienda", name: "Referente", phone: "333 1234567" }));
      } catch (e) {
        return e as ZodError;
      }
    })();
    expect(err?.issues[0]?.path[0]).toBe("companyName");
    const c = createCustomer(db, customerFormInput({ kind: "azienda", name: "Referente", companyName: "Acme Srl", phone: "333 1234567", id: "evil", createdAt: 1 }));
    expect(c.companyName).toBe("Acme Srl");
    expect(c.id).not.toBe("evil");
  });
});
