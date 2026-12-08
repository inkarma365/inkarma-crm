import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apiQuota, customer, domainName, user } from "@/db/schema";
import { etagOf } from "@/server/api/etag";
import { saveCustomerDocument } from "@/server/customer-documents";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { createService } from "@/server/services";
import { API_NOW, setupApi } from "../helpers/api";
import { denylistViolations, expectNoDenylisted } from "../helpers/api-denylist";
import { projectInput } from "../helpers/project";

const READ_ALL = ["catalog:read", "customers:read", "jobs:read", "services:read", "domains:read"];

const PDF = Buffer.from("%PDF-1.4\n%fake body of a test document\n");

let dir: string;
const prevData = process.env.DATA_DIR;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "crm-api-docs-"));
  process.env.DATA_DIR = dir;
});
afterAll(() => {
  if (prevData === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = prevData;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** A customer with EVERY field filled, a project, a service and a domain: a field that leaks has something to leak. */
function fixture(scopes: string[]) {
  const api = setupApi({ scopes });
  const { db } = api;
  db.insert(user).values({ id: "u1", name: "Anna Verdi", email: "anna@x.it", role: "user", createdAt: API_NOW, updatedAt: API_NOW }).run();
  const c = createCustomer(
    db,
    {
      kind: "azienda",
      name: "Mario Rossi",
      companyName: "Rossi Srl",
      taxCode: "01234567890",
      phone: "347 123 4567",
      email: "mario@rossi.it",
      addressParts: {
        street: "Via Roma",
        number: "12",
        kmNumber: null,
        postalCode: "44121",
        city: "Ferrara",
        province: "FE",
        country: "IT",
        intercom: "Rossi",
        notes: "citofono rotto",
        source: "google",
        placeId: "place-secret-id",
        verifiedAt: 123456,
      },
      notes: "cliente storico",
      privacyAccepted: true,
    },
    API_NOW,
  );
  const { job } = createJob(db, intakeInput.parse(projectInput(c.id, { title: "Sito vetrina Rossi" })), "u1", api.deps);
  const d1 = crypto.randomUUID();
  db.insert(domainName).values({ id: d1, customerId: c.id, name: "rossi.it", expiresAtManual: "2027-05-01", renewalPriceCents: 1500, createdById: "u1", createdAt: API_NOW, updatedAt: API_NOW }).run();
  const s = createService(
    db,
    c.id,
    { kind: "hosting", description: "Hosting Pro rossi.it", domainId: d1, provider: "Aruba", priceCents: 12000, costCents: 7000, period: "annuale", nextRenewalAt: "2027-03-12", notes: "piano pro" },
    "u1",
    API_NOW,
  );
  return { api, db, c, job, s, domainId: d1 };
}

describe("catalog.get", () => {
  it("lists active categories with services and assignable users: no email, no service accounts", async () => {
    const { api } = fixture(["catalog:read"]);
    const r = await api.call("/catalog");
    expect(r.status).toBe(200);
    const cat = r.body.categories.find((c: { id: string }) => c.id === "siti_web");
    expect(cat).toMatchObject({ id: "siti_web", label: expect.any(String), color: expect.any(String) });
    expect(cat.services.length).toBeGreaterThan(0);
    expect(cat.services[0]).toEqual({ id: expect.any(String), label: expect.any(String) });
    // the two people (admin and Anna), not the service account "Agente"
    expect(r.body.users).toEqual([
      { id: "admin1", name: "Admin" },
      { id: "u1", name: "Anna Verdi" },
    ]);
    expect(JSON.stringify(r.body)).not.toContain("anna@x.it");
    expect(JSON.stringify(r.body)).not.toContain(api.account.id);
    expectNoDenylisted(r.body);
  });

  it("needs catalog:read", async () => {
    const { api } = fixture(["customers:read"]);
    const r = await api.call("/catalog");
    expect(r.status).toBe(403);
    expect(r.body.error.missingScopes).toEqual(["catalog:read"]);
  });
});

describe("search.get", () => {
  it("returns only the groups the key can read", async () => {
    const { api, c } = fixture(["customers:read"]);
    const r = await api.call("/search", { query: { q: "rossi" } });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["customers"]);
    expect(r.body.customers).toEqual([{ id: c.id, name: "Mario Rossi" }]);
  });

  it("jobs:read alone: jobs without the customer name; domains and services stay absent", async () => {
    const { api, job } = fixture(["jobs:read"]);
    const r = await api.call("/search", { query: { q: "vetrina" } });
    expect(Object.keys(r.body)).toEqual(["jobs"]);
    expect(r.body.jobs).toEqual([{ id: job.id, code: job.code, title: "Sito vetrina Rossi", status: "brief" }]);
  });

  it("every read scope: all four groups, the customer name appears with customers:read", async () => {
    const { api, c, s, domainId } = fixture(READ_ALL);
    const r = await api.call("/search", { query: { q: "rossi" } });
    expect(r.status).toBe(200);
    expect(r.body.customers.map((x: { id: string }) => x.id)).toEqual([c.id]);
    expect(r.body.jobs[0]).toMatchObject({ title: "Sito vetrina Rossi", customerName: "Mario Rossi" });
    expect(r.body.domains).toEqual([{ id: domainId, name: "rossi.it", customerName: "Rossi Srl" }]);
    expect(r.body.services).toEqual([{ id: s.id, description: "Hosting Pro rossi.it", customerId: c.id, cancelled: false, customerName: "Rossi Srl" }]);
    expectNoDenylisted(r.body);
  });

  it("without customers:read a customer term finds nothing: name, company, email and phone are not matched", async () => {
    const { api } = fixture(["jobs:read", "domains:read", "services:read"]);
    // (a full email also normalises to the domain "rossi.it": that is a domain-name match, not customer data)
    for (const term of ["Mario", "Rossi Srl", "mario@rossi", "347 123 4567", "rossi"]) {
      const r = await api.call("/search", { query: { q: term } });
      expect(r.status, term).toBe(200);
      // "rossi" is also in the project title and the domain: only those own fields match
      if (term !== "rossi") expect(r.body, term).toEqual({ jobs: [], domains: [], services: [] });
    }
    const own = await api.call("/search", { query: { q: "rossi" } });
    expect(own.body.jobs).toHaveLength(1); // title "Sito vetrina Rossi"
    expect(own.body.services).toEqual([expect.objectContaining({ description: "Hosting Pro rossi.it" })]);
    const withCustomers = api.addKey(["jobs:read", "customers:read"]);
    const via = await api.call("/search", { query: { q: "mario@rossi" }, key: withCustomers.plaintext });
    expect(via.body.jobs).toHaveLength(1); // the same term DOES find the project through its customer with customers:read
  });

  it("services:read alone: services without the customer name", async () => {
    const { api, s, c } = fixture(["services:read"]);
    const r = await api.call("/search", { query: { q: "hosting" } });
    expect(r.body).toEqual({ services: [{ id: s.id, description: "Hosting Pro rossi.it", customerId: c.id, cancelled: false }] });
  });

  it("403 without any read scope covered by the search; 422 without q", async () => {
    const { api } = fixture(["customers:write", "tasks:read"]);
    const r = await api.call("/search", { query: { q: "rossi" } });
    expect(r.status).toBe(403);
    const ok = fixture(["customers:read"]).api;
    expect((await ok.call("/search")).status).toBe(422);
  });

  it("a one-character term matches nothing", async () => {
    const { api } = fixture(READ_ALL);
    const r = await api.call("/search", { query: { q: "r" } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ customers: [], jobs: [], domains: [], services: [] });
  });
});

describe("customers.list", () => {
  it("pages newest first with an opaque cursor, without gaps or repeats", async () => {
    const { api, db } = fixture(["customers:read"]);
    for (let i = 0; i < 5; i++) createCustomer(db, { name: `Cliente ${i}`, email: `c${i}@x.it` }, new Date(API_NOW.getTime() + (i + 1) * 1000));
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const r = await api.call("/customers", { query: { limit: "2", ...(cursor ? { cursor } : {}) } });
      expect(r.status).toBe(200);
      expect(r.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...r.body.items.map((x: { name: string }) => x.name));
      cursor = r.body.nextCursor ?? undefined;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(["Cliente 4", "Cliente 3", "Cliente 2", "Cliente 1", "Cliente 0", "Mario Rossi"].slice(0, 6));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("q searches name, email and phone; limit is capped at 100; a bad cursor is 400", async () => {
    const { api, c } = fixture(["customers:read"]);
    const byEmail = await api.call("/customers", { query: { q: "rossi.it" } });
    expect(byEmail.body.items.map((x: { id: string }) => x.id)).toEqual([c.id]);
    const byPhone = await api.call("/customers", { query: { q: "347 123" } });
    expect(byPhone.body.items.map((x: { id: string }) => x.id)).toEqual([c.id]);
    expect((await api.call("/customers", { query: { limit: "101" } })).status).toBe(422);
    expect((await api.call("/customers", { query: { limit: "0" } })).status).toBe(422);
    const bad = await api.call("/customers", { query: { cursor: "not-a-cursor" } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_cursor");
  });

  it("items carry the contact data of customers:read and pass the denylist", async () => {
    const { api } = fixture(["customers:read"]);
    const r = await api.call("/customers");
    expect(r.body.items[0]).toMatchObject({ email: "mario@rossi.it", phone: "347 123 4567", privacyAcceptedAt: API_NOW.toISOString() });
    expectNoDenylisted(r.body);
  });
});

describe("customers.get", () => {
  it("returns the full customer DTO: allowlist, no Places data, ETag of the customer", async () => {
    const { api, c } = fixture(["customers:read"]);
    const r = await api.call(`/customers/${c.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      id: c.id,
      kind: "azienda",
      name: "Mario Rossi",
      companyName: "Rossi Srl",
      taxCode: "01234567890",
      notes: "cliente storico",
      createdAt: API_NOW.toISOString(),
      email: "mario@rossi.it",
      phone: "347 123 4567",
      address: "Via Roma 12, 44121 Ferrara (FE)",
      addressParts: { street: "Via Roma", number: "12", kmNumber: null, postalCode: "44121", city: "Ferrara", province: "FE", country: "IT", intercom: "Rossi", notes: "citofono rotto" },
      privacyAcceptedAt: API_NOW.toISOString(),
    });
    expect(JSON.stringify(r.body)).not.toContain("place-secret-id");
    expect(r.headers.get("etag")).toBe(etagOf(r.body));
    expectNoDenylisted(r.body);
  });

  it("sub-objects follow the scopes: jobs, services, domains", async () => {
    const { api, c, job, s, domainId } = fixture(["customers:read", "jobs:read"]);
    const jobsOnly = await api.call(`/customers/${c.id}`);
    expect(jobsOnly.body.jobs).toEqual([{ id: job.id, code: job.code, title: "Sito vetrina Rossi", status: "brief", deadline: null, createdAt: expect.any(String) }]);
    expect(jobsOnly.body).not.toHaveProperty("services");
    expect(jobsOnly.body).not.toHaveProperty("domains");

    const svc = api.addKey(["customers:read", "services:read"]);
    const r2 = await api.call(`/customers/${c.id}`, { key: svc.plaintext });
    expect(r2.body.services.map((x: { id: string }) => x.id)).toEqual([s.id]);
    expect(r2.body.services[0]).not.toHaveProperty("createdById");
    expect(r2.body).not.toHaveProperty("jobs");

    const dom = api.addKey(["customers:read", "domains:read"]);
    const r3 = await api.call(`/customers/${c.id}`, { key: dom.plaintext });
    expect(r3.body.domains).toEqual([{ id: domainId, name: "rossi.it", managedByUs: true, expiresOn: "2027-05-01", renewalPriceCents: 1500 }]);
    expect(r3.body).not.toHaveProperty("services");

    // the ETag is the customer's alone: it does not change with the scopes (sub-objects) of the key
    expect(r2.headers.get("etag")).toBe(jobsOnly.headers.get("etag"));
    expect(r3.headers.get("etag")).toBe(jobsOnly.headers.get("etag"));
  });

  it("all sub-objects together pass the denylist", async () => {
    const { api, c } = fixture(READ_ALL);
    const r = await api.call(`/customers/${c.id}`);
    expect(r.body.jobs).toHaveLength(1);
    expect(r.body.services).toHaveLength(1);
    expect(r.body.domains).toHaveLength(1);
    expect(denylistViolations(r.body)).toEqual([]);
  });

  it("404 for an unknown id", async () => {
    const { api } = fixture(["customers:read"]);
    const r = await api.call("/customers/nope");
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("not_found");
  });
});

describe("customers.create", () => {
  const body = { name: "Luisa Bianchi", email: "luisa@x.it", notes: "da richiamare" };

  it("needs customers:write and, with contact fields, customers:contact", async () => {
    const { api } = fixture(["customers:write"]);
    const denied = await api.call("/customers", { method: "POST", body });
    expect(denied.status).toBe(403);
    expect(denied.body.error.missingScopes).toEqual(["customers:contact"]);
    const noWrite = api.addKey(["customers:contact"]);
    const d2 = await api.call("/customers", { method: "POST", body, key: noWrite.plaintext });
    expect(d2.status).toBe(403);
    expect(d2.body.error.missingScopes).toEqual(["customers:write"]);
  });

  it("creates with both scopes: 201, ETag; contact fields echoed only to customers:read", async () => {
    const { api, db } = fixture(["customers:write", "customers:contact"]);
    const r = await api.call("/customers", { method: "POST", body });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: "Luisa Bianchi", kind: "privato", notes: "da richiamare" });
    expect(r.body).not.toHaveProperty("email");
    const stored = db.select().from(customer).where(eq(customer.id, r.body.id)).get()!;
    expect(stored.email).toBe("luisa@x.it");
    expect(stored.contactChangedByServiceAt?.getTime()).toBe(API_NOW.getTime()); // an agent-created customer is flagged like a changed contact

    const reader = api.addKey(["customers:write", "customers:contact", "customers:read"]);
    const r2 = await api.call("/customers", { method: "POST", body: { ...body, name: "Altra Persona" }, key: reader.plaintext });
    expect(r2.body.email).toBe("luisa@x.it");
    const got = await api.call(`/customers/${r2.body.id}`, { key: reader.plaintext });
    expect(r2.headers.get("etag")).toBe(got.headers.get("etag"));
  });

  it("validation: unknown field, no phone or email, bad email", async () => {
    const { api } = fixture(["customers:write", "customers:contact"]);
    expect((await api.call("/customers", { method: "POST", body: { ...body, publicToken: "x" } })).status).toBe(422);
    const none = await api.call("/customers", { method: "POST", body: { name: "Solo Nome" } });
    expect(none.status).toBe(422); // only plain fields: the scopes are enough, the service then wants a phone or an email
    expect(none.body.error.code).toBe("validation_failed");
    expect(none.body.error.fields.phone).toBeDefined();
    const badMail = await api.call("/customers", { method: "POST", body: { name: "A", email: "non-una-mail" } });
    expect(badMail.status).toBe(422);
    expect(badMail.body.error.fields.email).toBeDefined();
  });

  it("a structured address is stored as typed (source manuale, no Places data)", async () => {
    const { api, db } = fixture(["customers:write", "customers:contact"]);
    const r = await api.call("/customers", {
      method: "POST",
      body: { name: "Via Test", phone: "3331112222", addressParts: { street: "Via Po", number: "3", postalCode: "10100", city: "Torino", province: "TO" } },
    });
    expect(r.status).toBe(201);
    const stored = db.select().from(customer).where(eq(customer.id, r.body.id)).get()!;
    expect(stored.address).toBe("Via Po 3, 10100 Torino (TO)");
    expect(stored.addressParts).toMatchObject({ source: "manuale", placeId: null, verifiedAt: null, country: "IT" });
    const bad = await api.call("/customers", { method: "POST", body: { name: "CAP", phone: "3331112222", addressParts: { street: "Via Po", postalCode: "12" } } });
    expect(bad.status).toBe(422);
  });
});

describe("customers.update", () => {
  async function etagFor(api: ReturnType<typeof fixture>["api"], id: string) {
    return (await api.call(`/customers/${id}`)).headers.get("etag")!;
  }

  it("428 without If-Match; 412 with a stale ETag and nothing is written; then 200 with the new one", async () => {
    const { api, c, db } = fixture(["customers:read", "customers:write"]);
    const etag = await etagFor(api, c.id);
    const none = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Nuovo Nome" } });
    expect(none.status).toBe(428);
    const stale = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Nuovo Nome" }, ifMatch: '"vecchio"' });
    expect(stale.status).toBe(412);
    expect(db.select().from(customer).where(eq(customer.id, c.id)).get()!.name).toBe("Mario Rossi");
    const ok = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Nuovo Nome" }, ifMatch: etag });
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe("Nuovo Nome");
    const newEtag = ok.headers.get("etag");
    expect(newEtag).not.toBe(etag);
    expect(newEtag).toBe(await etagFor(api, c.id)); // the PATCH answer carries the ETag a GET would give
    const again = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Ancora" }, ifMatch: etag });
    expect(again.status).toBe(412);
  });

  it("a partial update keeps every other field, including the address and consent", async () => {
    const { api, c, db } = fixture(["customers:read", "customers:write"]);
    const r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { notes: null, taxCode: "99999999999" }, ifMatch: await etagFor(api, c.id) });
    expect(r.status).toBe(200);
    const stored = db.select().from(customer).where(eq(customer.id, c.id)).get()!;
    expect(stored).toMatchObject({ notes: null, taxCode: "99999999999", name: "Mario Rossi", companyName: "Rossi Srl", email: "mario@rossi.it", phone: "347 123 4567" });
    expect(stored.address).toBe("Via Roma 12, 44121 Ferrara (FE)");
    expect(stored.privacyAcceptedAt).toEqual(API_NOW);
    expect(stored.addressParts).toMatchObject({ placeId: "place-secret-id" }); // untouched, not rewritten
  });

  it("fields need their own scope: contact fields need customers:contact, plain fields customers:write", async () => {
    const { api, c } = fixture(["customers:read", "customers:write"]);
    const etag = await etagFor(api, c.id);
    const r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { email: "nuova@rossi.it" }, ifMatch: etag });
    expect(r.status).toBe(403);
    expect(r.body.error.missingScopes).toEqual(["customers:contact"]);
    const mixed = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "X", phone: "3330000000" }, ifMatch: etag });
    expect(mixed.status).toBe(403);
    expect(mixed.body.error.missingScopes).toEqual(["customers:contact"]);
    const contactOnly = api.addKey(["customers:read", "customers:contact"]);
    const plain = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "X" }, ifMatch: etag, key: contactOnly.plaintext });
    expect(plain.status).toBe(403);
    expect(plain.body.error.missingScopes).toEqual(["customers:write"]);
    const ok = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { email: "nuova@rossi.it" }, ifMatch: etag, key: contactOnly.plaintext });
    expect(ok.status).toBe(200);
    expect(ok.body.email).toBe("nuova@rossi.it");
  });

  it("a changed email (or phone) by the service account sets contactChangedByServiceAt; other changes do not", async () => {
    const { api, c, db } = fixture(["customers:read", "customers:write", "customers:contact"]);
    const flag = () => db.select().from(customer).where(eq(customer.id, c.id)).get()!.contactChangedByServiceAt;
    expect(flag()).toBeNull();
    let etag = await etagFor(api, c.id);
    let r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Mario R.", notes: "x", privacyAccepted: false }, ifMatch: etag });
    expect(r.status).toBe(200);
    expect(flag()).toBeNull(); // name, notes and consent are not a destination
    r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { email: "mario@rossi.it" }, ifMatch: r.headers.get("etag")! });
    expect(flag()).toBeNull(); // same email: nothing changed
    r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { email: "nuova@rossi.it" }, ifMatch: r.headers.get("etag")! });
    expect(r.status).toBe(200);
    expect(flag()).toEqual(API_NOW);
    etag = r.headers.get("etag")!;
    db.update(customer).set({ contactChangedByServiceAt: null }).where(eq(customer.id, c.id)).run();
    r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { phone: "3339998888" }, ifMatch: etag });
    expect(flag()).toEqual(API_NOW);
  });

  it("clearing both email and phone is a 422 from the service rules", async () => {
    const { api, c } = fixture(["customers:read", "customers:contact"]);
    const r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { email: null, phone: null }, ifMatch: await etagFor(api, c.id) });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("validation_failed");
  });

  it("replacing and clearing the structured address", async () => {
    const { api, c, db } = fixture(["customers:read", "customers:contact"]);
    let r = await api.call(`/customers/${c.id}`, {
      method: "PATCH",
      body: { addressParts: { street: "Corso Italia", number: "1", postalCode: "20100", city: "Milano", province: "MI" } },
      ifMatch: await etagFor(api, c.id),
    });
    expect(r.status).toBe(200);
    expect(r.body.address).toBe("Corso Italia 1, 20100 Milano (MI)");
    r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { addressParts: null }, ifMatch: r.headers.get("etag")! });
    expect(r.body.address).toBeNull();
    expect(r.body.addressParts).toBeNull();
    expect(db.select().from(customer).where(eq(customer.id, c.id)).get()!.address).toBeNull();
  });

  it("write-only key: the answer leaves the contact fields out; 404 for an unknown id; empty body is 422", async () => {
    const { api, c } = fixture(["customers:read", "customers:write"]);
    const etag = await etagFor(api, c.id);
    const writer = api.addKey(["customers:write"]);
    const r = await api.call(`/customers/${c.id}`, { method: "PATCH", body: { name: "Scritto" }, ifMatch: etag, key: writer.plaintext });
    expect(r.status).toBe(200);
    for (const k of ["email", "phone", "address", "addressParts", "privacyAcceptedAt"]) expect(r.body).not.toHaveProperty(k);
    expect(r.headers.get("etag")).toBe(await etagFor(api, c.id)); // still the ETag of the full customer
    expect(etag).not.toBe(r.headers.get("etag"));
    expect((await api.call("/customers/nope", { method: "PATCH", body: { name: "X" }, ifMatch: '"x"', key: writer.plaintext })).status).toBe(404);
    expect((await api.call(`/customers/${c.id}`, { method: "PATCH", body: {}, ifMatch: await etagFor(api, c.id), key: writer.plaintext })).status).toBe(422);
  });
});

describe("customers documents", () => {
  function withDocument(scopes: string[]) {
    const f = fixture(scopes);
    const doc = saveCustomerDocument(
      f.db,
      { customerId: f.c.id, file: { buffer: PDF, name: "Preventivo token.pdf" }, category: "preventivo", title: "Preventivo sito", amountCents: 150000, notes: "valido 30 giorni" },
      "u1",
      API_NOW,
    );
    return { ...f, doc };
  }

  it("lists metadata: no path, no uploader; the file name is under untrusted", async () => {
    const { api, c, doc } = withDocument(["customers:documents"]);
    const r = await api.call(`/customers/${c.id}/documents`);
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      {
        id: doc.id,
        customerId: c.id,
        category: "preventivo",
        title: "Preventivo sito",
        docDate: "2026-12-08",
        amountCents: 150000,
        quoteStatus: "bozza",
        notes: "valido 30 giorni",
        mime: "application/pdf",
        size: PDF.length,
        createdAt: API_NOW.toISOString(),
        untrusted: { originalName: "Preventivo token.pdf" },
      },
    ]);
    expect(JSON.stringify(r.body)).not.toContain("customers/"); // the storage path
    // the only denylist hit is the uploaded file NAME, which is why it sits under `untrusted`
    expect(denylistViolations({ ...r.body.items[0], untrusted: undefined })).toEqual([]);
  });

  it("needs customers:documents (customers:read is not enough); 404 for an unknown customer", async () => {
    const { api, c } = withDocument(["customers:read"]);
    expect((await api.call(`/customers/${c.id}/documents`)).status).toBe(403);
    const ok = api.addKey(["customers:documents"]);
    expect((await api.call("/customers/nope/documents", { key: ok.plaintext })).status).toBe(404);
  });

  it("downloads the file as an attachment and counts its bytes against download_bytes", async () => {
    const { api, doc, db } = withDocument(["customers:documents"]);
    const r = await api.call(`/documents/${doc.id}/download`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-length")).toBe(String(PDF.length));
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="Preventivo token\.pdf"/);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await r.res.arrayBuffer()).equals(PDF)).toBe(true);
    const q = db.select().from(apiQuota).where(eq(apiQuota.apiKeyId, api.key.id)).all();
    expect(q).toEqual([expect.objectContaining({ bucket: "download_bytes", count: PDF.length })]);
  });

  it("429 quota_exceeded when the file does not fit the daily quota; nothing is consumed", async () => {
    const { api, doc, db } = withDocument(["customers:documents"]);
    const small = api.addKey(["customers:documents"], { quotas: { download_bytes: PDF.length - 1 } });
    const r = await api.call(`/documents/${doc.id}/download`, { key: small.plaintext });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("quota_exceeded");
    expect(db.select().from(apiQuota).where(eq(apiQuota.apiKeyId, small.id)).all().every((x) => x.count === 0)).toBe(true);
  });

  it("404 for an unknown document, and for a row whose file is gone", async () => {
    const { api, doc, db } = withDocument(["customers:documents"]);
    expect((await api.call("/documents/nope/download")).status).toBe(404);
    db.update((await import("@/db/schema")).customerDocument).set({ path: `customers/${doc.customerId}/missing.pdf` }).run();
    expect((await api.call(`/documents/${doc.id}/download`)).status).toBe(404);
  });
});
