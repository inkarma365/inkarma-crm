import type { Settings } from "@/domain/defaults";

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

export type Brand = {
  /** Commercial name, shown in the header band (text only: no remote images). */
  name: string;
  /** `#rrggbb`. */
  color: string;
  company: BrandCompany;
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
