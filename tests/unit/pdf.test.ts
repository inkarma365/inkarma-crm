import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { readPdf } from "../helpers/pdf-text";
import { renderConditionsPreview } from "@/pdf/conditions-preview";

describe("project sheet", () => {
  it("renders the project and conditions", async () => {
    const pdf = await readPdf(await renderConditionsPreview(createTestDb(), { workspace: "web", text: "BOZZA — condizioni di esempio" }, "https://crm.example.com"));
    expect(pdf.flat).toContain("ANTEPRIMA");
    expect(pdf.flat).toContain("Progetto di esempio");
    expect(pdf.flat).toContain("condizioni di esempio");
    expect(pdf.flat).not.toContain("Dataflow");
  });
});
