import type { Db } from "@/db/client";
import type { Deps } from "@/server/deps";
import { refreshDomainWhois } from "@/server/domain-lookup";
import { checkDomainNow } from "@/server/uptime";

const logFail = (what: string) => (e: unknown) => console.error(`[domini] ${what}`, e);

/**
 * What happens after a domain is created or renamed: WHOIS/DNS lookup and, if the monitor is on, a
 * first uptime check. Both start at once and are NOT awaited by the caller (they take seconds); the
 * returned promise settles when both are done and never rejects (failures are logged). `onDone`
 * runs after each, to refresh the pages. Shared by the "domini" server action and the external API.
 */
export function startDomainReading(
  db: Db,
  id: string,
  deps: Deps,
  opts: { monitor: boolean; onDone?: (id: string) => void },
): Promise<void> {
  const step = (what: string, run: () => Promise<unknown>) =>
    Promise.resolve()
      .then(run)
      .then(() => opts.onDone?.(id))
      .catch(logFail(what));
  const steps = [step("refreshDomainWhois", () => refreshDomainWhois(db, id, { now: () => deps.now() }))];
  if (opts.monitor) steps.push(step("checkDomainNow", () => checkDomainNow(db, id, deps)));
  return Promise.all(steps).then(() => undefined);
}
