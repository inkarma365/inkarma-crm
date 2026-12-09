"use server";

import { getDb } from "@/db/client";
import type { CustomerOption, DomainOption, IntakeAfter, IntakePayload, LinkableJob } from "@/domain/intake";
import { getLocale } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { findCustomers } from "@/server/customers";
import { getDeps } from "@/server/deps";
import {
  customerDomainOptions,
  linkableJobs,
  submitCustomer,
  submitIntake,
  toCustomerOption,
  type CustomerResult,
  type IntakeResult,
} from "@/server/intake";

const AFTER: IntakeAfter[] = ["open", "print", "sign"];

/**
 * Creates the project. On success the client clears the draft and navigates to `url`
 * (`/progetti/<id>`, `?stampa=1` or `?firma=1` according to `after`).
 * `intakeId` (the draft's uuid) makes a retried save return the job already created.
 */
export async function createJobAction(input: IntakePayload, after: IntakeAfter, intakeId?: string): Promise<IntakeResult> {
  const user = await requireUser();
  return submitIntake(getDb(), input, AFTER.includes(after) ? after : "open", user.id, getDeps(), intakeId, await getLocale());
}

export async function searchCustomersAction(q: string): Promise<CustomerOption[]> {
  await requireUser();
  if (typeof q !== "string") return [];
  return findCustomers(getDb(), q.slice(0, 100), 8).map(toCustomerOption);
}

export async function createCustomerAction(input: unknown): Promise<CustomerResult> {
  await requireUser();
  return submitCustomer(getDb(), input, new Date(), await getLocale());
}

export async function linkableJobsAction(customerId: string): Promise<LinkableJob[]> {
  await requireUser();
  if (typeof customerId !== "string" || !customerId) return [];
  return linkableJobs(getDb(), customerId);
}

/** The customer's domains, for the project's "Dominio" field. */
export async function customerDomainsAction(customerId: string): Promise<DomainOption[]> {
  await requireUser();
  if (typeof customerId !== "string" || !customerId) return [];
  return customerDomainOptions(getDb(), customerId);
}
