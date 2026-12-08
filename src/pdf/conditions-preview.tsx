import { renderToBuffer } from "@react-pdf/renderer";
import type { Db } from "@/db/client";
import { renderTemplate } from "@/domain/templates";
import type { ProjectSheetData } from "@/server/documents";
import { getBrandLogo } from "@/server/brand-logo";
import { getSettings } from "@/server/settings";
import { registerFonts } from "./fonts";
import { ReceiptDocument } from "./receipt";

export const PREVIEW_CODE = "ANTEPRIMA";
export type ConditionsPreviewInput = { text: string };
export function previewDocumentData(db: Db, input: ConditionsPreviewInput, baseUrl: string, now = new Date()): ProjectSheetData {
  const company = getSettings(db).company;
  const logo = getBrandLogo(db);
  return { company, logo: logo ? { dataUrl: logo.dataUrl, width: logo.width, height: logo.height } : null, job: { id: "anteprima", code: PREVIEW_CODE, categoriesLabel: "Esempio", servicesLabel: "", title: "Progetto di esempio", createdAt: now, urgency: "Normale", description: "Anteprima delle condizioni: documento non valido.", deadline: null, deadlineLabel: null, signature: null, createdBy: null }, customer: { kind: "privato", name: "Cliente di esempio", companyName: null, taxCode: null, phone: null, email: null, address: null }, domain: null, quote: null, conditions: renderTemplate(input.text, { ragioneSociale: company.legalName || company.name }), publicUrl: `${baseUrl}/s/anteprima`, jobUrl: `${baseUrl}/impostazioni/condizioni` };
}
export async function renderConditionsPreview(db: Db, input: ConditionsPreviewInput, baseUrl: string): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<ReceiptDocument data={previewDocumentData(db, input, baseUrl)} copies="cliente" />);
}
