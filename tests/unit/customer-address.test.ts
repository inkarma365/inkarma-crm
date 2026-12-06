import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { addressFieldErrors, addressLines, emptyAddressParts, isAddressEmpty, type AddressParts } from "@/domain/address";
import { customerFormPayload } from "@/domain/customer-form";
import { emptyDraft, parseDraft, serializeDraft } from "@/domain/intake";
import { createCustomer, customerFormInput, customerInput, updateCustomer } from "@/server/customers";
import { submitCustomer, toCustomerOption } from "@/server/intake";

const giovecca: AddressParts = {
  ...emptyAddressParts(),
  street: "Corso della Giovecca",
  number: "47/4",
  postalCode: "44121",
  city: "Ferrara",
  province: "FE",
  notes: "Scala B",
};

const base = { name: "Mario Rossi", phone: "333 1234567" };

describe("customerInput with a structured address", () => {
  it("accepts valid parts and normalizes them", () => {
    const r = customerInput.parse({ ...base, addressParts: { ...giovecca, province: "Ferrara", number: "snc" } });
    expect(r.addressParts).toMatchObject({ province: "FE", number: "SNC", country: "IT" });
  });

  it("turns an address with nothing typed into null", () => {
    expect(customerInput.parse({ ...base, addressParts: { ...emptyAddressParts(), notes: "solo note" } }).addressParts).toBeNull();
    expect(customerInput.parse({ ...base, addressParts: null }).addressParts).toBeNull();
    expect(customerInput.parse(base).addressParts).toBeUndefined();
  });

  it.each([
    ["street", "x".repeat(81)],
    ["number", "123456"],
    ["city", "x".repeat(31)],
    ["notes", "x".repeat(201)],
    ["postalCode", "441"],
    ["province", "Atlantide"],
  ] as const)("rejects %s = %j with a message on that field", (field, value) => {
    const r = customerInput.safeParse({ ...base, addressParts: { ...giovecca, [field]: value } });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["addressParts", field]);
  });

  it("rejects unknown keys in the address (strict)", () => {
    expect(customerInput.safeParse({ ...base, addressParts: { ...giovecca, lat: 44.8 } }).success).toBe(false);
  });

  it("a foreign postal code is not forced to 5 digits", () => {
    expect(customerInput.safeParse({ ...base, addressParts: { ...giovecca, country: "CH", province: "", postalCode: "8001" } }).success).toBe(true);
  });
});

describe("customer rows: address derived from the parts", () => {
  it("createCustomer writes the formatted address and the parts", () => {
    const db = createTestDb();
    const c = createCustomer(db, { ...base, address: "testo ignorato", addressParts: giovecca });
    expect(c.address).toBe("Corso della Giovecca 47/4, 44121 Ferrara (FE)");
    expect(c.addressParts).toMatchObject({ street: "Corso della Giovecca", postalCode: "44121", notes: "Scala B" });
  });

  it("a legacy customer with only the free-text address stays valid and readable", () => {
    const db = createTestDb();
    const c = createCustomer(db, { ...base, address: "Via Bologna 12, Ferrara" });
    expect(c.address).toBe("Via Bologna 12, Ferrara");
    expect(c.addressParts).toBeNull();
    // saving the dialog without touching the address keeps the free text
    const u = updateCustomer(db, c.id, customerFormInput({ ...base, email: "m@example.com", address: "Via Bologna 12, Ferrara", addressParts: null }));
    expect(u.address).toBe("Via Bologna 12, Ferrara");
    expect(u.addressParts).toBeNull();
    expect(toCustomerOption(u)).toMatchObject({ addressParts: null, addressText: "Via Bologna 12, Ferrara" });
  });

  it("completing a legacy address replaces the free text with the formatted one", () => {
    const db = createTestDb();
    const c = createCustomer(db, { ...base, address: "Via Bologna 12, Ferrara" });
    const u = updateCustomer(db, c.id, { ...base, address: "Via Bologna 12, Ferrara", addressParts: giovecca });
    expect(u.address).toBe("Corso della Giovecca 47/4, 44121 Ferrara (FE)");
  });

  it("an update without addressParts keeps the stored parts (and their text)", () => {
    const db = createTestDb();
    const c = createCustomer(db, { ...base, addressParts: giovecca });
    const u = updateCustomer(db, c.id, { ...base, address: "altro testo" });
    expect(u.addressParts?.street).toBe("Corso della Giovecca");
    expect(u.address).toBe("Corso della Giovecca 47/4, 44121 Ferrara (FE)");
  });

  it("clearing every field removes the address", () => {
    const db = createTestDb();
    const c = createCustomer(db, { ...base, addressParts: giovecca });
    const u = updateCustomer(db, c.id, { ...base, address: "", addressParts: emptyAddressParts() });
    expect(u.addressParts).toBeNull();
    expect(u.address).toBeNull();
  });

  it("intake: submitCustomer returns the address in the option, field errors under addressParts.*", () => {
    const db = createTestDb();
    const ok = submitCustomer(db, { ...base, addressParts: giovecca }, new Date());
    expect(ok.ok && ok.customer).toMatchObject({ addressParts: { city: "Ferrara" }, addressText: "Corso della Giovecca 47/4, 44121 Ferrara (FE)" });
    const bad = submitCustomer(db, { ...base, addressParts: { ...giovecca, postalCode: "12" } }, new Date());
    expect(bad).toEqual({ ok: false, fieldErrors: { "addressParts.postalCode": "Il CAP ha 5 cifre." } });
  });
});

describe("customer form helpers", () => {
  it("customerFormInput passes the address object or null, nothing else", () => {
    expect(customerFormInput({ name: "A", addressParts: giovecca }).addressParts).toEqual(giovecca);
    expect(customerFormInput({ name: "A", addressParts: null }).addressParts).toBeNull();
    expect("addressParts" in customerFormInput({ name: "A", addressParts: "Via Roma" })).toBe(false);
    expect("addressParts" in customerFormInput({ name: "A", addressParts: [1] })).toBe(false);
  });

  it("customerFormPayload sends null for an empty address and keeps the legacy text", () => {
    const form = {
      kind: "privato" as const,
      name: "Mario",
      companyName: "",
      taxCode: "",
      phone: "333",
      email: "",
      address: "Via Bologna 12",
      addressParts: emptyAddressParts(),
      notes: "",
      privacyAccepted: false,
    };
    expect(customerFormPayload(form, false)).toMatchObject({ address: "Via Bologna 12", addressParts: null });
    expect(customerFormPayload({ ...form, addressParts: giovecca }, false).addressParts).toEqual(giovecca);
  });

  it("addressFieldErrors: per-field messages for the form", () => {
    expect(addressFieldErrors(giovecca)).toEqual({});
    expect(addressFieldErrors(emptyAddressParts())).toEqual({});
    expect(addressFieldErrors({ ...giovecca, postalCode: "4412", province: "XYZ" })).toEqual({
      postalCode: "Il CAP ha 5 cifre.",
      province: "Scrivi la sigla della provincia, es. FE.",
    });
  });

  it("isAddressEmpty and addressLines", () => {
    expect(isAddressEmpty(null)).toBe(true);
    expect(isAddressEmpty({ ...emptyAddressParts(), intercom: "Rossi" })).toBe(true);
    expect(isAddressEmpty({ ...emptyAddressParts(), city: "Ferrara" })).toBe(false);
    expect(addressLines(giovecca)).toEqual(["Corso della Giovecca 47/4", "44121 Ferrara (FE)"]);
    expect(addressLines({ ...giovecca, number: null, kmNumber: "12" })[0]).toBe("Corso della Giovecca km 12");
    expect(addressLines({ ...giovecca, country: "CH", province: "", postalCode: "8001", city: "Zürich" })[1]).toBe("8001 Zürich, Svizzera");
  });
});

describe("intake draft keeps the customer's address", () => {
  const option = { id: "c1", kind: "privato" as const, name: "Mario", companyName: null, phone: "333", email: null, addressParts: giovecca, addressText: "x" };

  it("round-trips a valid address and drops an invalid one", () => {
    const d = { ...emptyDraft("web"), customer: option };
    expect(parseDraft(serializeDraft(d, new Date()), "web")?.draft.customer).toMatchObject({ addressParts: { city: "Ferrara" }, addressText: "x" });
    const bad = { ...d, customer: { ...option, addressParts: { ...giovecca, lat: 1 } } };
    expect(parseDraft(serializeDraft(bad as never, new Date()), "web")?.draft.customer?.addressParts).toBeNull();
    const old = { ...d, customer: { id: "c1", kind: "privato", name: "Mario" } };
    expect(parseDraft(serializeDraft(old as never, new Date()), "web")?.draft.customer).toMatchObject({ addressParts: null, addressText: null });
  });
});
