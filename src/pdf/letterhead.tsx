import { Image, Text, View } from "@react-pdf/renderer";
import type { Settings } from "@/domain/defaults";
import { fitLogo } from "@/domain/image-header";
import { MUTED, mm, semibold } from "./styles";

/** The logo as the PDF layer needs it: a data URL and the pixel size (for the proportions). */
export type PdfLogo = { dataUrl: string; width: number; height: number };

/** Largest logo box on the letterhead, in pt. */
export const LOGO_MAX_W = 180;
export const LOGO_MAX_H = 40;

type Company = Pick<Settings["company"], "name" | "legalName" | "address" | "vat" | "rea" | "pec" | "phone" | "email" | "website">;

/** The company details lines of the letterhead; empty fields are left out. */
export function companyLines(c: Company): string[] {
  return [
    [c.legalName, c.address].filter(Boolean).join(" · "),
    [c.vat && `P.IVA ${c.vat}`, c.rea && `REA ${c.rea}`, c.pec && `PEC ${c.pec}`].filter(Boolean).join(" · "),
    [c.phone && `Tel. ${c.phone}`, c.email, c.website?.replace(/^https?:\/\//, "")].filter(Boolean).join(" · "),
  ].filter(Boolean);
}

/**
 * Company letterhead: the logo on the left (at most 180 x 40 pt, proportions kept) and the company
 * details beside it. Without a logo: the company name in bold above the details, as the documents
 * always printed it. Reused by the project sheet and the quote PDF.
 */
export function Letterhead({ company, logo }: { company: Company; logo?: PdfLogo | null }) {
  const lines = companyLines(company);
  const muted = { fontSize: 7.5, color: MUTED, lineHeight: 1.4 };
  if (!logo) {
    return (
      <View>
        <Text style={{ ...semibold, fontSize: 15, lineHeight: 1.1, marginBottom: 2 }}>{company.name}</Text>
        {lines.map((l, i) => (
          <Text key={i} style={muted}>
            {l}
          </Text>
        ))}
      </View>
    );
  }
  const size = fitLogo(logo, LOGO_MAX_W, LOGO_MAX_H);
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an <img> */}
      <Image src={logo.dataUrl} style={{ width: size.width, height: size.height }} />
      <View style={{ flex: 1, paddingLeft: mm(6) }}>
        {lines.map((l, i) => (
          <Text key={i} style={{ ...muted, fontSize: 8 }}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}
