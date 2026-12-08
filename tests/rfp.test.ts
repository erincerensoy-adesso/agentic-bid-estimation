import { deflateRawSync } from "node:zlib";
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
    await expect(extractRfpText("rfp.txt", new Uint8Array())).rejects.toThrow(/PDF, DOCX, PPTX and XLSX/);
  });
});

/** A ZIP with deflated entries (no CRC checks in the reader), enough for a PPTX test. */
function zip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const data = deflateRawSync(Buffer.from(text));
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(Buffer.byteLength(text), 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(Buffer.byteLength(text), 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, data);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const slide = (...paras: string[]) =>
  `<p:sld><p:cSld><p:spTree>${paras.map((p) => `<a:p><a:r><a:t>${p}</a:t></a:r></a:p>`).join("")}</p:spTree></p:cSld></p:sld>`;

describe("PPTX extraction", () => {
  it("reads every slide in order, with its notes and decoded entities", async () => {
    const data = zip({
      "ppt/slides/slide2.xml": slide("Scope", "Mobile &amp; BFF only"),
      "ppt/slides/slide10.xml": slide("Go-live before Q3"),
      "ppt/slides/slide1.xml": slide("Kick-off"),
      "ppt/notesSlides/notesSlide2.xml": slide("Legacy core API stays"),
      "ppt/presentation.xml": "<p:presentation/>",
    });
    const doc = await extractRfpText("kickoff.pptx", data);
    expect(doc.text).toBe(
      "[Slide 1]\nKick-off\n\n[Slide 2]\nScope\nMobile & BFF only\nNotes: Legacy core API stays\n\n[Slide 10]\nGo-live before Q3",
    );
  });

  it("refuses an old PPT file with a hint to save it as PPTX", async () => {
    await expect(extractRfpText("deck.ppt", new Uint8Array([1, 2, 3]))).rejects.toThrow(/PPTX/);
  });

  it("refuses a file that is not a presentation", async () => {
    await expect(extractRfpText("broken.pptx", new Uint8Array([1, 2, 3]))).rejects.toThrow(/could not be read/);
  });
});
