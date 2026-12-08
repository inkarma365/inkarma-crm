import type { Db } from "@/db/client";
import type { Settings } from "@/domain/defaults";
import { getBrandLogo } from "@/server/brand-logo";

/** Main brand colour of the email layout (header band and button). */
export const BRAND_COLOR = "#5b2be0";

/** Company data shown in the email footer; empty fields are left out. */
export type BrandCompany = {
  legalName: string;
  vat: string;
  address: string;
  phone: string;
  email: string;
  website: string;
};

/** Content-ID of the inline logo attachment. */
export const LOGO_CID = "logo@crm";

/** The uploaded logo, sent inline (CID): no remote images in the emails. */
export type BrandLogoImage = { cid: typeof LOGO_CID; mime: "image/png" | "image/jpeg"; bytes: Buffer; width: number; height: number };

export type Brand = {
  /** Commercial name, shown in the header band (the logo replaces it when present). */
  name: string;
  /** `#rrggbb`. */
  color: string;
  company: BrandCompany;
  /** Set by `brandWithLogo`: the header shows it and the sender attaches it inline. */
  logo?: BrandLogoImage;
};

/** The brand of the agency, built from `settings.company`. */
export function brandFromSettings(settings: { company: Partial<Settings["company"]> & { name: string } }): Brand {
  const c = settings.company;
  return {
    name: c.name,
    color: BRAND_COLOR,
    company: {
      legalName: c.legalName ?? "",
      vat: c.vat ?? "",
      address: c.address ?? "",
      phone: c.phone ?? "",
      email: c.email ?? "",
      website: c.website ?? "",
    },
  };
}

/** `brandFromSettings` plus the uploaded logo, when there is one. For every email that is really sent. */
export function brandWithLogo(db: Db, settings: Parameters<typeof brandFromSettings>[0]): Brand {
  const brand = brandFromSettings(settings);
  const logo = getBrandLogo(db);
  return logo ? { ...brand, logo: { cid: LOGO_CID, mime: logo.mime, bytes: logo.bytes, width: logo.width, height: logo.height } } : brand;
}
