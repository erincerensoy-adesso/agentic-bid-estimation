/** Server-side RFP text extraction (spec 5.1). Nothing is written to disk. */
import { inflateRawSync } from "node:zlib";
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
  if (lower.endsWith(".pptx")) return { fileName, text: pptxText(fileName, data) };
  if (lower.endsWith(".ppt") || lower.endsWith(".doc")) {
    throw new RfpError(`${fileName}: old Office formats are not supported. Save it as ${lower.endsWith(".ppt") ? "PPTX" : "DOCX"} or PDF and upload it again.`);
  }
  throw new RfpError(`${fileName}: only PDF, DOCX, PPTX and XLSX files are accepted.`);
}

/** The text of every slide (and its speaker notes), in slide order, with "[Slide n]" markers. */
function pptxText(fileName: string, data: Uint8Array): string {
  let entries: Map<string, Buffer>;
  try {
    entries = unzip(Buffer.from(data), (name) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(name));
  } catch {
    throw new RfpError(`${fileName}: the presentation could not be read.`);
  }
  const num = (name: string) => Number(/(\d+)\.xml$/.exec(name)![1]);
  const slides = [...entries.keys()].filter((n) => n.startsWith("ppt/slides/")).sort((a, b) => num(a) - num(b));
  if (slides.length === 0) throw new RfpError(`${fileName}: the presentation has no slides.`);
  const parts: string[] = [];
  for (const name of slides) {
    const n = num(name);
    const text = slideText(entries.get(name)!.toString("utf8"));
    const notesXml = entries.get(`ppt/notesSlides/notesSlide${n}.xml`);
    const notes = notesXml ? slideText(notesXml.toString("utf8")) : "";
    if (text || notes) parts.push(`[Slide ${n}]\n${text}${notes ? `\nNotes: ${notes}` : ""}`);
  }
  return parts.join("\n\n");
}

/** Paragraphs of a DrawingML part: the text runs (a:t) of each a:p, one line per paragraph. */
function slideText(xml: string): string {
  const paras = xml.split(/<\/a:p>/).map((p) =>
    [...p.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1])).join(""),
  );
  return paras.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

/** A minimal ZIP reader (central directory; stored or deflated entries) for the entries the filter keeps. */
function unzip(buf: Buffer, keep: (name: string) => boolean): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!keep(name)) continue;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("bad local header");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw, { maxOutputLength: 64 * 1024 * 1024 }));
    else throw new Error("unsupported compression");
  }
  return out;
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
