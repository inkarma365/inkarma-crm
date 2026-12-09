import { z } from "zod";

/** ISO 8601 UTC timestamp (docs/api/DESIGN.md §8). */
export const iso = (d: Date): string => d.toISOString();
export const isoOrNull = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** A calendar date without time, `YYYY-MM-DD` in Europe/Rome. */
export const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Cents are always integers. */
export const centsSchema = z.number().int();
