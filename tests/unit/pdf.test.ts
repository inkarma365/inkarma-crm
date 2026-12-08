import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { readPdf } from "../helpers/pdf-text";
import { renderConditionsPreview } from "@/pdf/conditions-preview";
import { removeBrandLogo, saveBrandLogo } from "@/server/brand-logo";
import { testDeps } from "../helpers/deps";
import { logoFixture, makePng } from "../helpers/images";
import { renderQuotePdf } from "@/pdf/quote";
import type { QuotePdfData } from "@/server/quote-link";
import { DEFAULT_SETTINGS } from "@/domain/defaults";

describe("project sheet", () => {
  it("renders the project and conditions", async () => {
    const pdf = await readPdf(await renderConditionsPreview(createTestDb(), { text: "BOZZA — condizioni di esempio" }, "https://crm.example.com"));
    expect(pdf.flat).toContain("ANTEPRIMA");
    expect(pdf.flat).toContain("Progetto di esempio");
    expect(pdf.flat).toContain("condizioni di esempio");
    expect(pdf.flat).not.toContain("Dataflow");
  });
});

describe("project sheet letterhead", () => {
  const url = "https://crm.example.com";

  async function withLogo(bytes: Buffer, name: string) {
    const db = createTestDb();
    removeBrandLogo(db);
    saveBrandLogo(db, { bytes, originalName: name, byUserId: null }, testDeps().deps);
    return renderConditionsPreview(db, { text: "BOZZA — condizioni di esempio" }, url);
  }

  it("renders with a PNG logo, a JPEG logo and none, keeping the company details", async () => {
    for (const [bytes, name] of [[makePng(300, 100), "l.png"], [logoFixture("baseline.jpg"), "l.jpg"], [logoFixture("progressive.jpg"), "p.jpg"]] as const) {
      const pdf = await readPdf(await withLogo(bytes, name));
      expect(pdf.flat, name).toContain("ANTEPRIMA");
      expect(pdf.flat, name).toContain("P.IVA");
    }
  });

  it("embeds an image only when a logo is uploaded", async () => {
    const db = createTestDb();
    removeBrandLogo(db);
    const plain = await renderConditionsPreview(db, { text: "x" }, url);
    const logo = await withLogo(makePng(300, 100), "l.png");
    expect(plain.toString("latin1")).not.toContain("/Subtype /Image");
    expect(logo.toString("latin1")).toContain("/Subtype /Image");
  });
});

describe("quote pdf", () => {
  const base = (over: Partial<QuotePdfData> = {}): QuotePdfData => ({
    company: { ...DEFAULT_SETTINGS.company, name: "Studio Test", vat: "01234567890" },
    logo: null,
    number: "PRJ-2026-0001-v2",
    code: "PRJ-2026-0001",
    title: "Sito vetrina",
    version: 2,
    sentAt: new Date("2026-12-02T09:00:00Z"),
    validUntil: new Date("2027-01-01T09:00:00Z"),
    amountCents: 123_400,
    amountNote: "Pagamento a 30 giorni",
    vatRate: 22,
    customerKind: "azienda",
    description: "Realizzazione del sito.",
    customer: { name: "Mario Rossi", address: "Via Roma 1, Bari", taxCode: null },
    url: "https://crm.example.com/preventivo-abcdefghijklmnopqrstuvwxyz",
    conditions: "",
    ...over,
  });

  it("prints number, customer, total, note and the link", async () => {
    const pdf = await readPdf(await renderQuotePdf(base()));
    for (const t of ["PREVENTIVO", "PRJ-2026-0001-v2", "Mario Rossi", "Sito vetrina", "Pagamento a 30 giorni", "Imponibile", "IVA 22%", "/preventivo-abcdefghijklmnopqrstuvwxyz", "Studio Test"]) expect(pdf.flat).toContain(t);
    expect(pdf.flat).toMatch(/1\.234,00/);
    expect(pdf.flat).toMatch(/1\.505,48/); // gross: 1.234,00 + 22%
    expect(pdf.flat).toContain("+ IVA");
  });

  it("shows the gross with 'IVA inclusa' for a private customer, no VAT lines without a rate", async () => {
    const priv = await readPdf(await renderQuotePdf(base({ customerKind: "privato" })));
    expect(priv.flat).toContain("IVA inclusa");
    const none = await readPdf(await renderQuotePdf(base({ vatRate: 0 })));
    expect(none.flat).not.toContain("Imponibile");
    expect(none.flat).not.toContain("IVA 22%");
  });

  it("renders with and without logo, with and without conditions", async () => {
    const plain = await renderQuotePdf(base());
    const logo = await renderQuotePdf(base({ logo: { dataUrl: `data:image/png;base64,${makePng(300, 100).toString("base64")}`, width: 300, height: 100 } }));
    expect(plain.toString("latin1")).not.toContain("/Subtype /Image");
    expect(logo.toString("latin1")).toContain("/Subtype /Image");
    const cond = await readPdf(await renderQuotePdf(base({ conditions: "Condizioni generali di prova" })));
    expect(cond.flat).toContain("Condizioni generali di prova");
    expect((await readPdf(plain)).flat).not.toContain("Condizioni generali");
  });

  it("flows a long description onto more pages", async () => {
    const long = Array.from({ length: 140 }, (_, i) => `Riga ${i + 1} della descrizione molto lunga.`).join("\n");
    const pdf = await readPdf(await renderQuotePdf(base({ description: long })));
    expect(pdf.flat).toContain("Riga 140");
    expect(pdf.flat).toMatch(/Pagina 2 di \d/);
  });
});
