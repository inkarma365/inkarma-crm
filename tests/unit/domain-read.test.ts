import { beforeEach, expect, it, vi } from "vitest";
import { createCustomer } from "@/server/customers";
import { startDomainReading } from "@/server/domain-read";
import { refreshDomainWhois } from "@/server/domain-lookup";
import { createDomain } from "@/server/domains";
import { checkDomainNow } from "@/server/uptime";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

vi.mock("@/server/domain-lookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/domain-lookup")>()),
  refreshDomainWhois: vi.fn(async () => null),
}));
vi.mock("@/server/uptime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/uptime")>()),
  checkDomainNow: vi.fn(async () => null),
}));

beforeEach(() => {
  vi.mocked(refreshDomainWhois).mockReset().mockResolvedValue(null);
  vi.mocked(checkDomainNow).mockReset().mockResolvedValue(null);
});

it("reads WHOIS and, with the monitor on, checks the site; onDone runs after each", async () => {
  const db = createTestDb();
  const c = createCustomer(db, { name: "Mario", phone: "333 1234567" });
  const d = createDomain(db, { name: "a.it", customerId: c.id }, "u1");
  const onDone = vi.fn();
  await startDomainReading(db, d.id, testDeps().deps, { monitor: true, onDone });
  expect(refreshDomainWhois).toHaveBeenCalledWith(db, d.id, expect.objectContaining({ now: expect.any(Function) }));
  expect(checkDomainNow).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledTimes(2);
  vi.mocked(checkDomainNow).mockClear();
  await startDomainReading(db, d.id, testDeps().deps, { monitor: false });
  expect(checkDomainNow).not.toHaveBeenCalled();
});

it("never rejects: a failing step is logged and the other still runs", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const db = createTestDb();
  vi.mocked(refreshDomainWhois).mockRejectedValue(new Error("boom"));
  await expect(startDomainReading(db, "x", testDeps().deps, { monitor: true })).resolves.toBeUndefined();
  expect(checkDomainNow).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith("[domini] refreshDomainWhois", expect.any(Error));
  log.mockRestore();
});
