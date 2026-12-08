import { JOB_CODE_PREFIX } from "./catalog";

/** PRJ-2026-0001 (year at least 4 digits, counter min 4 digits). Codes issued before the unification keep WEB-/MKT-. */
export function formatJobCode(year: number, n: number, prefix: string = JOB_CODE_PREFIX): string {
  return `${prefix}-${year}-${String(n).padStart(4, "0")}`;
}
