import type { MxRecord } from "node:dns";
import { Resolver } from "node:dns/promises";
import type { DomainDnsSnapshot } from "@/db/schema";
import { hostname } from "./network";

export type LookupResolver = {
  resolveNs(name: string): Promise<string[]>;
  resolve4(name: string): Promise<string[]>;
  resolve6(name: string): Promise<string[]>;
  resolveMx(name: string): Promise<MxRecord[]>;
};

export function normalizeNameservers(nameservers: string[]): string[] {
  return [...new Set(nameservers.map(hostname).filter((name) => name !== null))].sort();
}

async function resolveRecord<T>(query: () => Promise<T>): Promise<T | undefined> {
  try {
    return await query();
  } catch {
    return undefined;
  }
}

export async function lookupDns(
  name: string,
  resolver: LookupResolver = new Resolver({ timeout: 5000, tries: 2 }),
): Promise<{ nameservers: string[]; dns: DomainDnsSnapshot }> {
  // A trailing dot makes each query absolute.
  const fqdn = name + ".";
  const [ns, a, aaaa, mx] = await Promise.all([
    resolveRecord(() => resolver.resolveNs(fqdn)),
    resolveRecord(() => resolver.resolve4(fqdn)),
    resolveRecord(() => resolver.resolve6(fqdn)),
    resolveRecord(() => resolver.resolveMx(fqdn)),
  ]);
  const dns: DomainDnsSnapshot = {};
  if (a) dns.a = [...new Set(a)].sort();
  if (aaaa) dns.aaaa = [...new Set(aaaa)].sort();
  if (mx) {
    dns.mx = mx.map(({ exchange, priority }) => ({
      exchange: exchange && exchange !== "." ? exchange.toLowerCase().replace(/\.$/, "") : ".",
      priority,
    })).sort((x, y) => x.priority - y.priority || x.exchange.localeCompare(y.exchange));
  }
  return { nameservers: normalizeNameservers(ns ?? []), dns };
}
