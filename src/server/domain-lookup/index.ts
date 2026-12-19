import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { domainName, renewalLog, type DomainDnsSnapshot, type WhoisSource } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import { normalizeDomainName } from "@/domain/domain-name";
import { addDaysKey, romeDateKey } from "@/domain/rome-time";
import { lookupDns, type LookupResolver } from "./dns";
import { guessDnsProvider } from "./dns-providers";
import { asLookupError, LookupError } from "./errors";
import { lookupRdap, type RdapFetch } from "./rdap";
import type { RegistryData } from "./registry";
import { lookupWhois, type WhoisQuery } from "./whois";

export { LookupError } from "./errors";

export type DomainRow = typeof domainName.$inferSelect;

/** What a lookup found. Every field may be missing: registries publish different subsets. */
export type LookupResult = RegistryData & {
  source: Exclude<WhoisSource, "manuale">;
  dnsProvider: string | null;
  dns: DomainDnsSnapshot;
};

type LookupDeps = {
  fetch?: RdapFetch;
  whoisQuery?: WhoisQuery;
  resolver?: LookupResolver;
};
type RefreshDeps = LookupDeps & { now: () => Date };
type LookupOutcome = { result: LookupResult } | {
  error: LookupError;
  live?: Awaited<ReturnType<typeof lookupDns>>;
};

async function lookupRegistry(name: string, deps: LookupDeps) {
  let rdapError: LookupError;
  try {
    return { ...await lookupRdap(name, deps.fetch), source: "rdap" as const };
  } catch (error) {
    rdapError = asLookupError(error);
    if (rdapError.code === "not_found") throw rdapError;
  }

  try {
    return { ...await lookupWhois(name, deps.whoisQuery), source: "whois" as const };
  } catch (error) {
    const whoisError = asLookupError(error);
    if (whoisError.code === "not_found" || whoisError.code === "rate_limited") throw whoisError;
    if (rdapError.code === "rate_limited" || rdapError.code === "timeout" ||
      (whoisError.code === "unsupported" && rdapError.code !== "unsupported")) throw rdapError;
    throw whoisError;
  }
}

async function lookupWithDns(raw: string, deps: LookupDeps): Promise<LookupOutcome> {
  if (process.env.DOMAIN_LOOKUP === "off") return { error: new LookupError("disabled") };
  const name = normalizeDomainName(raw);
  if (!name) return { error: new LookupError("invalid") };

  const [registry, live] = await Promise.all([
    lookupRegistry(name, deps).then((data) => ({ data }), (error: unknown) => ({ error: asLookupError(error) })),
    lookupDns(name, deps.resolver),
  ]);
  if ("error" in registry) return { error: registry.error, live };
  const nameservers = live.nameservers.length ? live.nameservers : registry.data.nameservers;
  return { result: { ...registry.data, nameservers, dnsProvider: guessDnsProvider(nameservers), dns: live.dns } };
}

/** RDAP first, WHOIS as fallback, plus live DNS (NS, A, AAAA, MX). Throws LookupError on failure. */
export async function lookupDomain(name: string, deps: LookupDeps = {}): Promise<LookupResult> {
  const outcome = await lookupWithDns(name, deps);
  if ("error" in outcome) throw outcome.error;
  return outcome.result;
}

/** Runs the lookup and writes its result. Registry and DNS failures never escape to the caller. */
export async function refreshDomainWhois(db: Db, domainId: string, deps: RefreshDeps): Promise<DomainRow | null> {
  const match = eq(domainName.id, domainId);
  const started = db.select().from(domainName).where(match).get();
  if (!started) return null;
  const now = deps.now();
  const outcome = await lookupWithDns(started.name, deps);

  // Re-read under a write transaction so simultaneous refreshes cannot log the same expiry change twice.
  return db.transaction((tx) => {
    const current = tx.select().from(domainName).where(match).get();
    if (!current) return null;
    const previousCheck = current.whoisCheckedAt?.getTime();
    if (current.name !== started.name || (previousCheck !== undefined &&
      (previousCheck > now.getTime() ||
      (previousCheck === now.getTime() && previousCheck !== started.whoisCheckedAt?.getTime())))) return current;

    if ("error" in outcome) {
      const { error, live } = outcome;
      const nameservers = live?.nameservers;
      const records = live?.dns;
      return tx.update(domainName).set({
        whoisCheckedAt: now,
        whoisError: error.message,
        ...(nameservers?.length && { nameservers, dnsProvider: guessDnsProvider(nameservers) }),
        ...(records && Object.keys(records).length && { dns: { ...current.dns, ...records } }),
      }).where(match).returning().get() ?? null;
    }

    const { result } = outcome;
    const fromDate = current.expiresAt && romeDateKey(current.expiresAt);
    const toDate = result.expiresAt && romeDateKey(result.expiresAt);
    // the renewal history is per customer: a domain without customer moves its expiry without a log row
    if (fromDate && toDate && toDate > fromDate && current.customerId) {
      tx.insert(renewalLog).values({
        id: randomUUID(),
        itemKind: "dominio",
        itemId: current.id,
        customerId: current.customerId,
        fromDate,
        toDate,
        amountCents: current.renewalPriceCents,
        byUserId: null,
        at: now,
      }).run();
    }
    // A partial reply (a thin registry whose registrar referral failed) must not erase what an
    // earlier lookup found: keep those fields, and when the expiry is the one missing, flag it so
    // the lookup is retried soon (6 h instead of 7 days) instead of dropping out of renewals.
    const lostExpiry = !result.expiresAt && !!current.expiresAt;
    return tx.update(domainName).set({
      registrar: result.registrar ?? current.registrar,
      registeredAt: result.registeredAt ?? current.registeredAt,
      expiresAt: result.expiresAt ?? current.expiresAt,
      nameservers: result.nameservers,
      dnsProvider: result.dnsProvider,
      dns: result.dns,
      whoisStatus: result.statuses,
      whoisSource: result.source,
      whoisCheckedAt: now,
      whoisError: lostExpiry ? "Il registro non ha indicato la scadenza: mostro l'ultima nota, riprovo più tardi" : null,
    }).where(match).returning().get() ?? null;
  }, { behavior: "immediate" });
}

type DueDeps = RefreshDeps & { sleep?: (milliseconds: number) => Promise<void> };
const HOUR_MS = 60 * 60 * 1000;

/** Refreshes stale domains in order, at most `limit` per tick. Returns how many were tried. */
export async function refreshDueWhois(db: Db, deps: DueDeps, limit = 10): Promise<number> {
  if (limit < 1) return 0;
  const now = deps.now();
  const nearExpiry = addDaysKey(romeDateKey(now), 45);
  const candidates = db.select().from(domainName).orderBy(asc(domainName.whoisCheckedAt), asc(domainName.id)).all();
  const due = candidates.filter((row) => {
    if (!row.whoisCheckedAt) return true;
    const expiry = effectiveExpiryKey(row);
    const intervalHours = row.whoisError ? 6 : expiry && expiry <= nearExpiry ? 24 : 7 * 24;
    return now.getTime() - row.whoisCheckedAt.getTime() >= intervalHours * HOUR_MS;
  }).slice(0, limit);

  for (const [index, row] of due.entries()) {
    if (index > 0) await (deps.sleep ?? sleep)(1500);
    await refreshDomainWhois(db, row.id, deps);
  }
  return due.length;
}
