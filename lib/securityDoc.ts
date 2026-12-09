/**
 * Word export of the "Security and data protection by Claude plan" panel: the Summary (pros and cons per plan) and the
 * Details table, with the chosen plan marked. Writes a minimal .docx (WordprocessingML in a zip) with node:zlib only.
 */
import { crc32, deflateRawSync } from "node:zlib";
import type { ComparisonMark, PlanComparison, PricingPlan } from "./types";

export const SECURITY_PLANS: PricingPlan[] = ["individual", "team", "enterprise"];
const SHORT: Record<PricingPlan, string> = { enterprise: "Enterprise", team: "Team", individual: "Individual" };
const MARK: Record<ComparisonMark, string> = { yes: "✓ ", partial: "~ ", no: "✕ ", info: "" };
const SHADE: Record<ComparisonMark, string | null> = { yes: "E6F4EA", partial: "FFF4DC", no: "FCE8E6", info: null };

/** Word file name: <bid-name>-security-data-protection-<YYYY-MM-DD>.docx. */
export function securityDocFileName(bidName: string, date = new Date()): string {
  const safe = (bidName.trim() || "bid").replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-");
  return `${safe}-security-data-protection-${date.toISOString().slice(0, 10)}.docx`;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function run(text: string, o: { bold?: boolean; color?: string; size?: number } = {}): string {
  const pr = [o.bold ? "<w:b/>" : "", o.color ? `<w:color w:val="${o.color}"/>` : "", o.size ? `<w:sz w:val="${o.size}"/>` : ""].join("");
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

function para(runs: string, o: { style?: string; keepNext?: boolean } = {}): string {
  const pr = [o.style ? `<w:pStyle w:val="${o.style}"/>` : "", o.keepNext ? "<w:keepNext/>" : ""].join("");
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${runs}</w:p>`;
}

const bullet = (text: string) => para(run(text), { style: "ListBullet" });

function cell(content: string, o: { width: number; shade?: string | null; span?: number; header?: boolean }): string {
  const pr = [
    `<w:tcW w:w="${o.width}" w:type="dxa"/>`,
    o.span ? `<w:gridSpan w:val="${o.span}"/>` : "",
    o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>` : "",
  ].join("");
  return `<w:tc><w:tcPr>${pr}</w:tcPr>${content}</w:tc>`;
}

function body(pc: PlanComparison, plan: PricingPlan, bidName: string, date: Date): string {
  const out: string[] = [];
  out.push(para(run("Security and data protection by Claude plan"), { style: "Title" }));
  const meta = [bidName.trim() && `Bid: ${bidName.trim()}`, `Chosen plan: ${SHORT[plan]}`, `As of ${pc.asOf}`, `Exported ${date.toISOString().slice(0, 10)}`]
    .filter(Boolean)
    .join(" · ");
  out.push(para(run(meta, { color: "555555" })));
  out.push(para(run(`Source: ${pc.source}.`, { color: "555555" })));

  out.push(para(run("Summary"), { style: "Heading1" }));
  for (const p of SECURITY_PLANS) {
    const d = pc.plans[p];
    out.push(para(run(SHORT[p]) + (p === plan ? run("  (chosen plan)", { color: "1A73E8" }) : ""), { style: "Heading2", keepNext: true }));
    out.push(para(run(d.covers, { color: "555555" })));
    out.push(para(run("Best for: ", { bold: true }) + run(d.bestFor)));
    out.push(para(run(d.buildsOn ? `Everything in ${SHORT[d.buildsOn]}, plus` : "Includes", { bold: true, color: "1E7E34" }), { keepNext: true }));
    out.push(...d.pros.map(bullet));
    out.push(para(run("Not included", { bold: true, color: "B3261E" }), { keepNext: true }));
    out.push(...d.cons.map(bullet));
  }

  out.push(para(run("Details"), { style: "Heading1" }));
  out.push(para(run("✓ favourable · ~ partly · ✕ not favourable. The chosen plan's column is marked *.", { color: "555555", size: 18 })));
  const total = 13958; // landscape A4 text width in twips
  const first = 2600;
  const col = Math.floor((total - first) / SECURITY_PLANS.length);
  const grid = `<w:tblGrid><w:gridCol w:w="${first}"/>${SECURITY_PLANS.map(() => `<w:gridCol w:w="${col}"/>`).join("")}</w:tblGrid>`;
  const rows: string[] = [];
  rows.push(
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${cell(para(run("Aspect", { bold: true })), { width: first, shade: "E8EAED" })}${SECURITY_PLANS.map((p) =>
      cell(para(run(SHORT[p] + (p === plan ? " *" : ""), { bold: true })) + para(run(pc.plans[p].covers, { color: "555555", size: 16 })), {
        width: col,
        shade: p === plan ? "D2E3FC" : "E8EAED",
      }),
    ).join("")}</w:tr>`,
  );
  for (const s of pc.sections) {
    rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(para(run(s.title, { bold: true })), { width: total, span: SECURITY_PLANS.length + 1, shade: "F1F3F4" })}</w:tr>`);
    for (const r of s.rows) {
      rows.push(
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(para(run(r.label, { bold: true, size: 18 })), { width: first })}${SECURITY_PLANS.map((p) => {
          const c = r[p];
          return cell(para(run(MARK[c.mark], { bold: true }) + run(c.text, { size: 18 })), { width: col, shade: SHADE[c.mark] });
        }).join("")}</w:tr>`,
      );
    }
  }
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((b) => `<w:${b} w:val="single" w:sz="4" w:color="BFBFBF"/>`).join("");
  out.push(
    `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>${grid}${rows.join("")}</w:tbl>`,
  );

  out.push(para(run(pc.disclaimer, { color: "555555", size: 18 })));
  out.push(para(run("Sources", { bold: true, size: 18 })));
  out.push(...pc.sources.map((s) => para(run(s, { size: 18 }), { style: "ListBullet" })));
  // A4 landscape, 2 cm margins.
  out.push(`<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`);
  return out.join("");
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const STYLES = `${XML}<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:color w:val="1F1F1F"/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F1F1F"/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="1F1F1F"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/></w:pPr></w:style>
</w:styles>`;

const NUMBERING = `${XML}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const CONTENT_TYPES = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;

const ROOT_RELS = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const DOC_RELS = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`;

/** Builds the Word document for the given chosen plan. */
export function buildSecurityDoc(pc: PlanComparison, plan: PricingPlan, bidName = "", date = new Date()): Buffer {
  const doc = `${XML}<w:document ${W}><w:body>${body(pc, plan, bidName, date)}</w:body></w:document>`;
  return zip([
    ["[Content_Types].xml", CONTENT_TYPES],
    ["_rels/.rels", ROOT_RELS],
    ["word/_rels/document.xml.rels", DOC_RELS],
    ["word/document.xml", doc],
    ["word/styles.xml", STYLES],
    ["word/numbering.xml", NUMBERING],
  ]);
}

/** Minimal zip writer (deflate, no zip64): enough for a few small XML parts. */
function zip(files: [string, string][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const data = Buffer.from(text, "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
