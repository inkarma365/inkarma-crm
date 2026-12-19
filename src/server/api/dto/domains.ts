import { z } from "zod";
import { SITE_STATUSES, WHOIS_SOURCES } from "@/db/schema";
import { effectiveExpiryKey } from "@/domain/domain-expiry";
import type { DomainRow } from "@/server/domains";
import { centsSchema, dateKeySchema, iso, isoOrNull } from "./common";

export const domainSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** null: a domain without customer. */
  customerId: z.string().nullable(),
  /** Only with customers:read; null without customer. */
  customerLabel: z.string().nullable().optional(),
  managedByUs: z.boolean(),
  renewalPriceCents: centsSchema.nullable(),
  reminderEnabled: z.boolean(),
  /** Effective expiry (the later of the registry's and the typed one), YYYY-MM-DD in Europe/Rome. */
  expiresOn: dateKeySchema.nullable(),
  expiresAtManual: dateKeySchema.nullable(),
  notes: z.string().nullable(),
  monitorEnabled: z.boolean(),
  /** Never carries user:pass@ (stripped even from legacy rows). */
  monitorUrl: z.string().nullable(),
  whois: z.object({
    registrar: z.string().nullable(),
    registeredAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    nameservers: z.array(z.string()).nullable(),
    dnsProvider: z.string().nullable(),
    dns: z
      .object({
        a: z.array(z.string()).optional(),
        aaaa: z.array(z.string()).optional(),
        mx: z.array(z.object({ exchange: z.string(), priority: z.number() })).optional(),
      })
      .nullable(),
    status: z.array(z.string()).nullable(),
    source: z.enum(WHOIS_SOURCES).nullable(),
    checkedAt: z.string().nullable(),
    error: z.string().nullable(),
  }),
  site: z.object({
    status: z.enum(SITE_STATUSES).nullable(),
    httpStatus: z.number().int().nullable(),
    responseMs: z.number().int().nullable(),
    error: z.string().nullable(),
    checkedAt: z.string().nullable(),
    since: z.string().nullable(),
    sslExpiresAt: z.string().nullable(),
    sslIssuer: z.string().nullable(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DomainDto = z.infer<typeof domainSchema>;

/** `user:pass@` is dropped from a monitored address (new ones are refused on input; legacy rows may still have it). */
export function stripUserinfo(url: string | null): string | null {
  if (url === null) return null;
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return url;
    u.username = "";
    u.password = "";
    return u.href;
  } catch {
    return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1");
  }
}

/** Explicit allowlist: `createdById` and the failure counters are internal. */
export function toDomainDto(d: DomainRow, opts: { customerLabel?: string | null } = {}): DomainDto {
  return {
    id: d.id,
    name: d.name,
    customerId: d.customerId,
    ...(opts.customerLabel !== undefined && { customerLabel: opts.customerLabel }),
    managedByUs: d.managedByUs,
    renewalPriceCents: d.renewalPriceCents,
    reminderEnabled: d.reminderEnabled,
    expiresOn: effectiveExpiryKey(d),
    expiresAtManual: d.expiresAtManual,
    notes: d.notes,
    monitorEnabled: d.monitorEnabled,
    monitorUrl: stripUserinfo(d.monitorUrl),
    whois: {
      registrar: d.registrar,
      registeredAt: isoOrNull(d.registeredAt),
      expiresAt: isoOrNull(d.expiresAt),
      nameservers: d.nameservers,
      dnsProvider: d.dnsProvider,
      dns: d.dns,
      status: d.whoisStatus,
      source: d.whoisSource,
      checkedAt: isoOrNull(d.whoisCheckedAt),
      error: d.whoisError,
    },
    site: {
      status: d.siteStatus,
      httpStatus: d.siteHttpStatus,
      responseMs: d.siteResponseMs,
      error: d.siteError,
      checkedAt: isoOrNull(d.siteCheckedAt),
      since: isoOrNull(d.siteStatusSince),
      sslExpiresAt: isoOrNull(d.sslExpiresAt),
      sslIssuer: d.sslIssuer,
    },
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
  };
}

/**
 * What the ETag of a domain stands for: only the fields a PATCH can change, plus `updatedAt`. The
 * monitor and WHOIS refreshes write the rest every few minutes and must not make If-Match fail.
 */
export function domainEtagDto(d: DomainRow) {
  return {
    id: d.id,
    name: d.name,
    customerId: d.customerId,
    managedByUs: d.managedByUs,
    renewalPriceCents: d.renewalPriceCents,
    reminderEnabled: d.reminderEnabled,
    expiresAtManual: d.expiresAtManual,
    monitorEnabled: d.monitorEnabled,
    monitorUrl: stripUserinfo(d.monitorUrl),
    notes: d.notes,
    updatedAt: iso(d.updatedAt),
  };
}
