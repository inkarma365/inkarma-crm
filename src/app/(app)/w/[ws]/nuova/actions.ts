"use server";

import { getDb } from "@/db/client";
import type { CustomerOption, IntakeAfter, IntakePayload, LinkableJob } from "@/domain/intake";
import { requireUser } from "@/lib/session";
import { findCustomers } from "@/server/customers";
import { getDeps } from "@/server/deps";
import {
  linkableRecoveryJobs,
  submitCustomer,
  submitIntake,
  toCustomerOption,
  type CustomerResult,
  type IntakeResult,
} from "@/server/intake";

const AFTER: IntakeAfter[] = ["open", "print", "sign"];

/**
 * Creates the job. On success the client clears the draft and navigates to `url`
 * (`/pratiche/<id>`, `?stampa=1` or `?firma=1` according to `after`).
 * `intakeId` (the draft's uuid) makes a retried save return the job already created.
 */
export async function createJobAction(input: IntakePayload, after: IntakeAfter, intakeId?: string): Promise<IntakeResult> {
  const user = await requireUser();
  return submitIntake(getDb(), input, AFTER.includes(after) ? after : "open", user.id, getDeps(), intakeId);
}

export async function searchCustomersAction(q: string): Promise<CustomerOption[]> {
  await requireUser();
  if (typeof q !== "string") return [];
  return findCustomers(getDb(), q.slice(0, 100), 8).map(toCustomerOption);
}

export async function createCustomerAction(input: unknown): Promise<CustomerResult> {
  await requireUser();
  return submitCustomer(getDb(), input, new Date());
}

export async function linkableJobsAction(customerId: string): Promise<LinkableJob[]> {
  await requireUser();
  if (typeof customerId !== "string" || !customerId) return [];
  return linkableRecoveryJobs(getDb(), customerId);
}
