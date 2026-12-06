import { and, asc, desc, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobDevice } from "@/db/schema";
import type { Workspace } from "@/domain/catalog";
import { phoneDigits } from "@/domain/phone";
import { normalizeSerial } from "@/domain/serial";
import type { Status } from "@/domain/status";
import { customerIdsByPhone } from "@/server/customers";
import { describeDevices } from "@/server/status";

export type SearchJob = {
  id: string;
  code: string;
  customer: string;
  status: Status;
  workspace: Workspace;
  /** Short device description, e.g. "HDD WD Blue". */
  devices: string;
};
export type SearchResult = { jobs: SearchJob[]; customers: { id: string; name: string }[] };

export const SEARCH_MAX = 20;
const MAX_CUSTOMERS = 5;
const TRACKING_MIN = 5;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const like = (col: SQL | typeof job.code, term: string) => sql`${col} like ${`%${escapeLike(term)}%`} escape '\\'`;

/**
 * Global search (⌘K): job code, device serial / printedSerial, tracking number (typed on the
 * job; at least 5 characters), customer name, company, email and phone digits (only for
 * phone-like queries with at least 4 digits).
 * Jobs matched directly come first, then the jobs of matching customers. At most 20 results.
 */
const CLOSED: Status[] = ["riconsegnato", "annullato"];

/**
 * `openOnly`: only non-terminal jobs, filtered in SQL before the cap (a customer with many closed
 * jobs must not hide the open one), e.g. the job picker of "+ Attività".
 */
export function searchAll(db: Db, rawQ: string, opts: { openOnly?: boolean } = {}): SearchResult {
  const open = opts.openOnly ? notInArray(job.status, CLOSED) : undefined;
  const q = (rawQ ?? "").trim().slice(0, 100);
  if (q.length < 2) return { jobs: [], customers: [] };

  // customers
  const custConds: SQL[] = [
    like(sql`${customer.name}`, q),
    like(sql`${customer.companyName}`, q),
    like(sql`${customer.email}`, q),
  ];
  if (/^[\d\s+\-/.()]+$/.test(q) && phoneDigits(q).length >= 4) {
    const ids = customerIdsByPhone(db, q);
    if (ids.length) custConds.push(inArray(customer.id, ids));
  }
  const custRows = db
    .select({ id: customer.id, name: customer.name })
    .from(customer)
    .where(or(...custConds))
    .orderBy(asc(customer.name))
    .limit(50)
    .all();

  // jobs: by code, device serial or tracking number
  const serial = normalizeSerial(q);
  const tracking = q.replace(/\s+/g, "");
  const byTracking =
    tracking.length >= TRACKING_MIN && /\d/.test(tracking)
      ? like(sql`replace(${job.tracking}, ' ', '')`, tracking)
      : undefined;
  const direct = db
    .selectDistinct({ id: job.id, createdAt: job.createdAt })
    .from(job)
    .leftJoin(jobDevice, eq(jobDevice.jobId, job.id))
    .leftJoin(device, eq(device.id, jobDevice.deviceId))
    .where(and(or(like(job.code, q), like(sql`${device.serial}`, serial), like(sql`${device.printedSerial}`, serial), byTracking), open))
    .orderBy(desc(job.createdAt))
    .limit(SEARCH_MAX)
    .all()
    .map((r) => r.id);
  const viaCustomer = custRows.length
    ? db
        .select({ id: job.id })
        .from(job)
        .where(
          and(
            inArray(
              job.customerId,
              custRows.map((c) => c.id),
            ),
            open,
          ),
        )
        .orderBy(desc(job.createdAt))
        .limit(SEARCH_MAX)
        .all()
        .map((r) => r.id)
    : [];

  const customers = custRows.slice(0, MAX_CUSTOMERS);
  const jobIds = [...new Set([...direct, ...viaCustomer])].slice(0, SEARCH_MAX - customers.length);
  if (jobIds.length === 0) return { jobs: [], customers };

  const rows = db
    .select({ id: job.id, code: job.code, status: job.status, workspace: job.workspace, customer: customer.name })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(inArray(job.id, jobIds))
    .all();
  const devs = db
    .select({ jobId: jobDevice.jobId, type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(inArray(jobDevice.jobId, jobIds))
    .orderBy(asc(jobDevice.position))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const jobs = jobIds.map((id) => {
    const r = byId.get(id)!;
    return { ...r, devices: describeDevices(devs.filter((d) => d.jobId === id)) };
  });
  return { jobs, customers };
}
