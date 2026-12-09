import { z } from "zod";
import { provinceCode } from "./provinces";
import { vmsg } from "../i18n/zod.ts";
import domainMsg from "../i18n/messages/server-domain.ts";

export { provinceCode, isProvinceCode } from "./provinces";

/**
 * A structured postal address (JSON column `customer.addressParts`, snapshots in `shipment`).
 * `customer.address` keeps the formatted text (`formatAddress`) for receipts and legacy data.
 * - `country`: ISO 3166-1 alpha-2, upper case ("IT");
 * - `province`: two-letter plate code for Italy, "" when unknown or abroad;
 * - `number` or `kmNumber`: house number ("47/4", "12/A", "SNC") or road kilometre;
 * - `source`: "google" when picked from Places (deferred), "manuale" when typed;
 * - `verifiedAt`: epoch ms of the last Places / locality check, null when never verified.
 */
export type AddressParts = {
  street: string;
  number: string | null;
  kmNumber: string | null;
  postalCode: string;
  city: string;
  province: string;
  country: string;
  intercom: string | null;
  notes: string | null;
  source: "google" | "manuale";
  placeId: string | null;
  verifiedAt: number | null;
};

/** Sender or recipient of a shipment: address plus the contact the courier needs. */
export type ShipmentParty = AddressParts & {
  /** Name printed on the parcel (person or company). */
  name: string;
  phone: string;
  email: string | null;
};

/** Field → Italian message. Empty object = valid. */
export type FieldErrors = Partial<Record<keyof ShipmentParty, string>>;

/** Paccofacile limits (address book / shipment fields, setup-account-rubrica.md). */
export const ADDRESS_LIMITS = {
  street: 80,
  number: 5,
  kmNumber: 5,
  postalCode: 15,
  city: 30,
  name: 50,
  phone: 15,
  email: 254,
  intercom: 60,
  notes: 200,
} as const;

/** "SNC" (senza numero civico): accepted as house number. TODO(task0): verificare che `save` lo accetti. */
// i18n: data (the Italian abbreviation SNC is a value, not UI copy)
export const NO_HOUSE_NUMBER = "SNC";

/** Phone as sent to the courier: digits and a leading "+", no spaces or separators. */
export function shippingPhone(raw: string): string {
  const t = raw.trim();
  const digits = t.replace(/\D/g, "");
  return t.startsWith("+") ? `+${digits}` : digits;
}

const trimmed = (max: number) => z.string().trim().max(max, vmsg(domainMsg, "address.max", { max }));
const nullableTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max, vmsg(domainMsg, "address.max", { max }))
    .nullable()
    .transform((v) => (v ? v : null));

const addressShape = {
  street: trimmed(ADDRESS_LIMITS.street),
  number: nullableTrimmed(ADDRESS_LIMITS.number),
  kmNumber: nullableTrimmed(ADDRESS_LIMITS.kmNumber).refine((v) => v === null || /^\d+$/.test(v), {
    message: vmsg(domainMsg, "address.kmNumber"),
  }),
  postalCode: trimmed(ADDRESS_LIMITS.postalCode),
  city: trimmed(ADDRESS_LIMITS.city),
  province: z
    .string()
    .trim()
    .max(60)
    .transform((v, ctx) => {
      if (!v) return "";
      const code = provinceCode(v);
      if (code) return code;
      if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase(); // foreign region codes
      ctx.addIssue({ code: "custom", message: vmsg(domainMsg, "address.provinceHint") });
      return z.NEVER;
    }),
  country: z
    .string()
    .trim()
    .transform((v) => (v || "IT").toUpperCase())
    .refine((v) => /^[A-Z]{2}$/.test(v), { message: vmsg(domainMsg, "address.country") }),
  intercom: nullableTrimmed(ADDRESS_LIMITS.intercom),
  notes: nullableTrimmed(ADDRESS_LIMITS.notes),
  source: z.enum(["google", "manuale"]),
  placeId: z.string().trim().max(300).nullable(),
  verifiedAt: z.number().int().nonnegative().nullable(),
};

const contactShape = {
  name: trimmed(ADDRESS_LIMITS.name),
  phone: z
    .string()
    .trim()
    .refine((v) => shippingPhone(v).length <= ADDRESS_LIMITS.phone, { message: vmsg(domainMsg, "address.phoneLong", { max: ADDRESS_LIMITS.phone }) }),
  email: z
    .string()
    .trim()
    .max(ADDRESS_LIMITS.email)
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, { message: vmsg(domainMsg, "address.emailInvalid") }),
};

/** "snc" in any case → "SNC". */
function normalizeSnc<T extends { number: string | null }>(p: T): T {
  return { ...p, number: p.number && p.number.toUpperCase() === NO_HOUSE_NUMBER ? NO_HOUSE_NUMBER : p.number };
}

/**
 * Structured address, shared by client and server. All address fields may be empty: the address is
 * optional for a customer and becomes mandatory only for a shipment (`validateForShipping`).
 * Normalizes: trims, upper-cases country and "snc", turns a long province name into its code.
 */
export const addressPartsSchema = z.object(addressShape).strict().transform(normalizeSnc);

/** Address plus contact (lab in the settings, snapshots of a shipment), same normalization. */
export const shipmentPartySchema = z
  .object({ ...addressShape, ...contactShape })
  .strict()
  .transform(normalizeSnc);

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["it"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "Via Roma 12" / "Strada Statale 16 km 120" / "Via Roma" (no number). */
function streetLine(p: AddressParts): string {
  const n = p.number?.trim();
  const km = p.kmNumber?.trim();
  return [p.street.trim(), n || (km ? `km ${km}` : "")].filter(Boolean).join(" ");
}

/**
 * One-line address: "Corso della Giovecca 47/4, 44121 Ferrara (FE)"; abroad
 * "Bahnhofstrasse 1, 8001 Zürich, Svizzera". Empty parts are skipped.
 */
export function formatAddress(p: AddressParts): string {
  const street = streetLine(p);
  const country = (p.country || "IT").toUpperCase();
  const place = [p.postalCode.trim(), p.city.trim()].filter(Boolean).join(" ");
  if (country === "IT") {
    const prov = p.province.trim() ? ` (${p.province.trim()})` : "";
    return [street, place ? place + prov : prov.trim()].filter(Boolean).join(", ");
  }
  return [street, place, countryName(country)].filter(Boolean).join(", ");
}

/**
 * What a courier booking needs, field by field (Italian messages, UX §12.5):
 * street, postal code, city, province code (Italy) and country; house number or road kilometre
 * ("SNC" when there is none); name on the parcel and a phone, both required by Paccofacile `save`.
 * The email is recommended, not required (a customer may have only a phone).
 */
export function validateForShipping(party: ShipmentParty): FieldErrors {
  const e: FieldErrors = {};
  const country = (party.country || "").trim().toUpperCase();
  if (!party.street.trim()) e.street = vmsg(domainMsg, "shipping.street");
  else if (party.street.trim().length > ADDRESS_LIMITS.street) e.street = vmsg(domainMsg, "shipping.streetLong", { max: ADDRESS_LIMITS.street });
  const number = party.number?.trim() ?? "";
  const km = party.kmNumber?.trim() ?? "";
  if (!number && !km) e.number = vmsg(domainMsg, "shipping.number");
  else if (number.length > ADDRESS_LIMITS.number) e.number = vmsg(domainMsg, "shipping.numberLong", { max: ADDRESS_LIMITS.number });
  else if (!number && !/^\d{1,5}$/.test(km)) e.kmNumber = vmsg(domainMsg, "shipping.kmNumber");
  if (!party.postalCode.trim()) e.postalCode = vmsg(domainMsg, "shipping.postalCode");
  else if (country === "IT" && !/^\d{5}$/.test(party.postalCode.trim())) e.postalCode = vmsg(domainMsg, "shipping.postalCodeIt");
  else if (party.postalCode.trim().length > ADDRESS_LIMITS.postalCode) e.postalCode = vmsg(domainMsg, "shipping.postalCodeLong");
  if (!party.city.trim()) e.city = vmsg(domainMsg, "shipping.city");
  else if (party.city.trim().length > ADDRESS_LIMITS.city) e.city = vmsg(domainMsg, "shipping.cityLong", { max: ADDRESS_LIMITS.city });
  if (!/^[A-Z]{2}$/.test(country)) e.country = vmsg(domainMsg, "shipping.country");
  else if (country === "IT" && !provinceCode(party.province)) e.province = vmsg(domainMsg, "shipping.province");
  if (!party.name.trim()) e.name = vmsg(domainMsg, "shipping.name");
  else if (party.name.trim().length > ADDRESS_LIMITS.name) e.name = vmsg(domainMsg, "shipping.nameLong", { max: ADDRESS_LIMITS.name });
  const phone = shippingPhone(party.phone ?? "");
  if (phone.replace("+", "").length < 6) e.phone = vmsg(domainMsg, "shipping.phone");
  else if (phone.length > ADDRESS_LIMITS.phone) e.phone = vmsg(domainMsg, "shipping.phoneLong", { max: ADDRESS_LIMITS.phone });
  return e;
}

/**
 * True when nothing that locates the address was typed (street, number, km, postal code, city):
 * such an address is stored as `null` (the customer simply has no structured address).
 */
export function isAddressEmpty(p: AddressParts | null | undefined): boolean {
  if (!p) return true;
  return ![p.street, p.number, p.kmNumber, p.postalCode, p.city].some((v) => v && v.trim());
}

/**
 * Two display lines: "Corso della Giovecca 47/4" and "44121 Ferrara (FE)" (abroad:
 * "8001 Zürich, Svizzera"). Empty strings for missing parts.
 */
export function addressLines(p: AddressParts): [string, string] {
  const country = (p.country || "IT").toUpperCase();
  const place = [p.postalCode.trim(), p.city.trim()].filter(Boolean).join(" ");
  const prov = country === "IT" && p.province.trim() ? `(${p.province.trim()})` : "";
  const second = country === "IT" ? [place, prov].filter(Boolean).join(" ") : [place, countryName(country)].filter(Boolean).join(", ");
  return [streetLine(p), second];
}

const POSTAL_CODE_IT = vmsg(domainMsg, "address.postalCodeIt");

/** An Italian postal code, when typed, has 5 digits. */
function postalCodeError(p: { country: string; postalCode: string }): string | null {
  const country = (p.country || "IT").trim().toUpperCase();
  const cap = p.postalCode.trim();
  return country === "IT" && cap && !/^\d{5}$/.test(cap) ? POSTAL_CODE_IT : null;
}

/**
 * The customer's optional address (customer form, intake): the shared schema plus the format of
 * what was typed: an Italian postal code has 5 digits. Completeness is checked only when shipping
 * (`validateForShipping`), never here.
 */
export const customerAddressSchema = addressPartsSchema.superRefine((p, ctx) => {
  const msg = postalCodeError(p);
  if (msg) ctx.addIssue({ code: "custom", path: ["postalCode"], message: msg });
});

/** Per-field messages of `customerAddressSchema` for the form (first message per field, all fields). */
export function addressFieldErrors(p: AddressParts): Partial<Record<keyof AddressParts, string>> {
  const out: Partial<Record<keyof AddressParts, string>> = {};
  const r = addressPartsSchema.safeParse(p);
  if (!r.success) {
    for (const i of r.error.issues) {
      const k = String(i.path[0] ?? "street") as keyof AddressParts;
      out[k] ??= i.message;
    }
  }
  const cap = postalCodeError(p);
  if (cap) out.postalCode ??= cap;
  return out;
}

/** An empty manual address (country IT), the starting value of a form. */
export function emptyAddressParts(): AddressParts {
  return {
    street: "",
    number: null,
    kmNumber: null,
    postalCode: "",
    city: "",
    province: "",
    country: "IT",
    intercom: null,
    notes: null,
    source: "manuale",
    placeId: null,
    verifiedAt: null,
  };
}

/**
 * Inverse of `formatAddress` for an Italian one-liner ("Corso della Giovecca 47/4, 44121 Ferrara
 * (FE)"), used by "Usa i dati di Azienda". Null when the text does not have that shape: the
 * operator then fills the fields by hand.
 */
export function parseFormattedAddress(text: string): AddressParts | null {
  const m = /^\s*(.+?)\s+(\d+[\w/-]*|SNC|snc)\s*,\s*(\d{5})\s+(.+?)\s*(?:\(\s*([A-Za-z]{2})\s*\))?\s*$/.exec(text);
  if (!m) return null;
  const province = m[5] ? m[5].toUpperCase() : (provinceCode(m[4]) ?? "");
  return {
    ...emptyAddressParts(),
    street: m[1].replace(/,$/, "").trim(),
    number: m[2].toUpperCase() === NO_HOUSE_NUMBER ? NO_HOUSE_NUMBER : m[2],
    postalCode: m[3],
    city: m[4].trim(),
    province,
  };
}
