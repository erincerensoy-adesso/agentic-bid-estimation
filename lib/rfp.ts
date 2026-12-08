/** Server-side RFP text extraction (spec 5.1). Nothing is written to disk. */
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export const RFP_MAX_TOTAL_BYTES = 50 * 1024 * 1024;

export interface RfpDocument {
  fileName: string;
  /** Text with page markers (PDF) or sheet and row markers (XLSX) so the LLM can cite a location. */
  text: string;
}

export class RfpError extends Error {}

export async function extractRfpText(fileName: string, data: Uint8Array): Promise<RfpDocument> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const pdf = await getDocumentProxy(data);
    const { text } = await extractText(pdf, { mergePages: false });
    return {
      fileName,
      text: text.map((t, i) => `[Page ${i + 1}]\n${t}`).join("\n\n"),
    };
  }
  if (lower.endsWith(".docx")) {
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(data) });
    return { fileName, text: value };
  }
  if (lower.endsWith(".xlsx")) return { fileName, text: await xlsxText(fileName, data) };
  throw new RfpError(`${fileName}: only PDF, DOCX and XLSX files are accepted.`);
}

/** Every non-empty row of every visible sheet, cells as displayed, separated by " | ". */
async function xlsxText(fileName: string, data: Uint8Array): Promise<string> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(data) as unknown as ArrayBuffer);
  } catch {
    throw new RfpError(`${fileName}: the spreadsheet could not be read.`);
  }
  const parts: string[] = [];
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const t = cell.text.replace(/\s+/g, " ").trim();
        if (t) cells.push(t);
      });
      if (cells.length) rows.push(`Row ${n}: ${cells.join(" | ")}`);
    });
    if (rows.length) parts.push(`[Sheet ${ws.name}]\n${rows.join("\n")}`);
  }
  return parts.join("\n\n");
}
