/**
 * Server health: how rounds of checks turn into a state, a timeline, an uptime percentage and a list
 * of incidents. Pure (no database, no network, no clock): the server layer (server/health.ts) feeds it.
 */

export const HEALTH_STATES = ["up", "degraded", "down"] as const;
export type HealthState = (typeof HEALTH_STATES)[number];

/** A certificate expiring in fewer days than this makes a server «degraded» (and alerts the team). */
export const CERT_WARN_DAYS = 14;
export const HEALTH_RETENTION_DAYS = 30;
export const TIMELINE_BUCKET_MS = 15 * 60_000;
export const TIMELINE_HOURS = 24;
export const INCIDENT_DAYS = 7;

const DAY_MS = 86_400_000;

/** All the checks of one server at one instant, reduced to what the state needs. */
export type Round = {
  /** Start of the round, ms since the epoch. */
  at: number;
  total: number;
  passed: number;
  /** Fewest certificate days left among the checks that read one. */
  certDaysLeft: number | null;
};

const rank: Record<HealthState, number> = { up: 0, degraded: 1, down: 2 };

export function worstState(a: HealthState | null, b: HealthState | null): HealthState | null {
  if (!a) return b;
  if (!b) return a;
  return rank[b] > rank[a] ? b : a;
}

/**
 * State of each round (ascending by time). Down: every check failed for `downAfter` rounds in a row.
 * Degraded: some check failed (also an all-failed round that has not lasted `downAfter` rounds yet) or a
 * certificate expires soon. Otherwise up.
 */
export function roundStates(rounds: readonly Round[], downAfter: number): HealthState[] {
  let allFailed = 0;
  return rounds.map((r) => {
    const failedAll = r.total > 0 && r.passed === 0;
    allFailed = failedAll ? allFailed + 1 : 0;
    if (failedAll && allFailed >= downAfter) return "down";
    if (r.passed < r.total) return "degraded";
    if (r.certDaysLeft !== null && r.certDaysLeft < CERT_WARN_DAYS) return "degraded";
    return "up";
  });
}

/** Overall state of a set of servers: the worst one, or null when none has data. */
export function overallState(states: readonly (HealthState | null)[]): HealthState | null {
  return states.reduce<HealthState | null>((acc, s) => worstState(acc, s), null);
}

export type TimelineBucket = { start: number; state: HealthState | null };

/** `hours` of history in 15-minute buckets ending at the bucket that contains `now`; worst state wins. */
export function timelineBuckets(
  rounds: readonly Round[], states: readonly HealthState[], now: number, hours = TIMELINE_HOURS,
): TimelineBucket[] {
  const count = Math.round((hours * 60 * 60_000) / TIMELINE_BUCKET_MS);
  const last = Math.floor(now / TIMELINE_BUCKET_MS) * TIMELINE_BUCKET_MS;
  const first = last - (count - 1) * TIMELINE_BUCKET_MS;
  const out: TimelineBucket[] = Array.from({ length: count }, (_, i) => ({ start: first + i * TIMELINE_BUCKET_MS, state: null }));
  rounds.forEach((r, i) => {
    const index = Math.floor((r.at - first) / TIMELINE_BUCKET_MS);
    if (index >= 0 && index < count) out[index].state = worstState(out[index].state, states[i]);
  });
  return out;
}

/**
 * Share of rounds since `since` in which the server was not down, as a percentage floored to two
 * decimals (a round never rounds up to 100). Null without rounds.
 */
export function uptimePercent(rounds: readonly Round[], states: readonly HealthState[], since: number): number | null {
  let total = 0;
  let notDown = 0;
  rounds.forEach((r, i) => {
    if (r.at < since) return;
    total++;
    if (states[i] !== "down") notDown++;
  });
  return total === 0 ? null : Math.floor((notDown / total) * 10_000) / 100;
}

export type Incident = {
  /** Worst state of the incident. */
  state: Exclude<HealthState, "up">;
  start: number;
  /** First round back to up, or null while it goes on. */
  end: number | null;
};

/** Runs of consecutive degraded/down rounds since `since`. */
export function incidents(rounds: readonly Round[], states: readonly HealthState[], since: number): Incident[] {
  const out: Incident[] = [];
  let open: Incident | null = null;
  rounds.forEach((r, i) => {
    if (r.at < since) return;
    const state = states[i];
    if (state === "up") {
      if (open) open.end = r.at;
      open = null;
    } else if (open) {
      if (state === "down") open.state = "down";
    } else {
      open = { state, start: r.at, end: null };
      out.push(open);
    }
  });
  return out;
}

export function incidentMinutes(i: Incident, now: number): number {
  return Math.max(0, Math.round(((i.end ?? now) - i.start) / 60_000));
}

export function certDaysLeft(expiresAt: number, now: number): number {
  return Math.floor((expiresAt - now) / DAY_MS);
}

/** «45 min», «2 h 05 min», «3 g 4 h» (Italian, short). */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return "meno di un minuto";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, "0")} min`;
  return `${Math.floor(hours / 24)} g ${hours % 24} h`;
}

export type StateRun = {
  /** `none` = no data. */
  state: "degraded" | "down" | "none";
  /** Start of the first bucket of the run, ms since the epoch. */
  start: number;
  /** End of the last bucket of the run (start of the next bucket), ms. */
  end: number;
};

/**
 * Runs of consecutive timeline buckets that were not «up» (same state merged; `up` runs skipped).
 * Used to give screen readers a short list instead of 96 cells.
 */
export function nonUpRuns(buckets: readonly TimelineBucket[]): StateRun[] {
  const out: StateRun[] = [];
  for (const b of buckets) {
    if (b.state === "up") continue;
    const state = b.state ?? "none";
    const last = out.at(-1);
    if (last && last.state === state && last.end === b.start) last.end = b.start + TIMELINE_BUCKET_MS;
    else out.push({ state, start: b.start, end: b.start + TIMELINE_BUCKET_MS });
  }
  return out;
}
