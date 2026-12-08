import { formatEuro } from "@/lib/format";

export type CustomerKind = "privato" | "azienda";

/** Net (imponibile) → VAT and gross, all in cents; VAT = round(net * rate / 100). */
export function quoteTotals(netCents: number, vatRate: number): { net: number; vat: number; gross: number } {
  const vat = Math.round((netCents * vatRate) / 100);
  return { net: netCents, vat, gross: netCents + vat };
}

/**
 * The quote amount as the customer reads it: a company sees "1.000,00 € + IVA", a private person
 * the gross "1.220,00 € IVA inclusa" (Codice del Consumo). Rate 0: the plain amount.
 */
export function formatQuoteAmount(netCents: number, kind: CustomerKind, vatRate: number): string {
  if (vatRate <= 0) return formatEuro(netCents);
  const t = quoteTotals(netCents, vatRate);
  return kind === "privato" ? `${formatEuro(t.gross)} IVA inclusa` : `${formatEuro(t.net)} + IVA`;
}

export type QuoteBreakdown = {
  /** The highlighted figure: net for a company, gross for a private person. */
  headline: string;
  /** "+ IVA" | "IVA inclusa" | "" (rate 0). */
  headlineNote: string;
  /** Imponibile / IVA n% / Totale, always shown below the headline; empty with rate 0. */
  rows: { label: string; value: string }[];
};

export function quoteBreakdown(netCents: number, kind: CustomerKind, vatRate: number): QuoteBreakdown {
  if (vatRate <= 0) return { headline: formatEuro(netCents), headlineNote: "", rows: [] };
  const t = quoteTotals(netCents, vatRate);
  return {
    headline: formatEuro(kind === "privato" ? t.gross : t.net),
    headlineNote: kind === "privato" ? "IVA inclusa" : "+ IVA",
    rows: [
      { label: "Imponibile", value: formatEuro(t.net) },
      { label: `IVA ${vatRate}%`, value: formatEuro(t.vat) },
      { label: "Totale", value: formatEuro(t.gross) },
    ],
  };
}
