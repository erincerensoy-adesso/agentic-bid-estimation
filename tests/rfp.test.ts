import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { extractRfpText, RfpError } from "../lib/rfp";

async function workbook(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("RFP text extraction", () => {
  it("reads every visible sheet of an XLSX, row by row, with sheet and row markers", async () => {
    const data = await workbook((wb) => {
      const req = wb.addWorksheet("Requirements");
      req.addRow(["ID", "Requirement", "Priority"]);
      req.addRow([]);
      req.addRow(["R1", "Integrate with  the\nlegacy core banking API", "Must"]);
      req.getCell("D3").value = { formula: "1+1", result: 2 };
      wb.addWorksheet("Empty");
      wb.addWorksheet("Internal", { state: "hidden" }).addRow(["Do not read"]);
    });
    const { fileName, text } = await extractRfpText("rfp.xlsx", data);
    expect(fileName).toBe("rfp.xlsx");
    expect(text).toBe(
      "[Sheet Requirements]\nRow 1: ID | Requirement | Priority\nRow 3: R1 | Integrate with the legacy core banking API | Must | 2",
    );
  });

  it("refuses a file that is not a spreadsheet, and other file types", async () => {
    await expect(extractRfpText("rfp.xlsx", new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(RfpError);
    await expect(extractRfpText("rfp.txt", new Uint8Array())).rejects.toThrow(/PDF, DOCX and XLSX/);
  });
});
