import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { config, modelCatalog } from "../lib/config";
import { buildReport, reportFileName } from "../lib/report";
import { readSavedBid, SavedBidError } from "../lib/savedBid";
import { parseTimeline } from "../lib/timelineParser";
import type { QuestionId } from "../lib/types";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("Excel report", () => {
  it("writes all sheets with numeric values and correct AI timeline totals", async () => {
    const timeline = await parseTimeline(await readFile(path.join(here, "fixtures", "timeline-template.xlsx")), "t.xlsx", config);
    timeline.lines = timeline.lines.map((l) => ({ ...l, capability: "AI Native" }));
    const levels = [2, 2, 2, 2, 1, 0, 1, 1, 1, 0, 1, 2] as const;
    const answers = Object.fromEntries(levels.map((level, i) => [`Q${i + 1}` as QuestionId, { level, source: "operator" as const }]));
    const buf = await buildReport(
      { bidName: "Acme Portal", clientName: "Acme", context: "Legacy core API stays in place.", timeline, allowedModelIds: ["claude-opus-5"], allowedHarnessIds: ["aifactory-claude-code"], answers, overrides: { QA: 3 }, pricingPlan: "team" },
      config,
      modelCatalog,
      new Date("2026-11-16T10:00:00Z"),
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Summary", "Role Comparison", "Resource Lines", "AI Timeline", "AI Cost", "Inputs", "Parameters", "Saved bid",
    ]);
    expect(wb.getWorksheet("Saved bid")!.state).toBe("veryHidden");
    const rc = wb.getWorksheet("Role Comparison")!;
    const qa = rc.getRows(2, 7)!.find((r) => r.getCell(1).value === "QA")!;
    expect(qa.getCell(6).value).toBe(3);
    expect(qa.getCell(7).value).toBe("Yes");
    expect(typeof qa.getCell(5).value).toBe("number"); // computed gain kept alongside
    const at = wb.getWorksheet("AI Timeline")!;
    const last = at.getRow(at.rowCount);
    const totalCell = last.getCell(last.cellCount).value as ExcelJS.CellFormulaValue;
    expect(typeof totalCell.result).toBe("number");
    const summary = wb.getWorksheet("Summary")!;
    const planRow = summary.getRows(1, summary.rowCount)!.find((r) => r.getCell(1).value === "Claude plan")!;
    expect(planRow.getCell(2).value).toBe(config.pricing.team.label);
    const ai = wb.getWorksheet("AI Cost")!;
    expect(ai.getRows(1, ai.rowCount)!.some((r) => r.getCell(1).value === config.pricing.individual.label)).toBe(true);
    const inp = wb.getWorksheet("Inputs")!;
    expect(inp.getRow(1).getCell(1).value).toBe("Bid context");
    expect(inp.getRow(2).getCell(1).value).toBe("Legacy core API stays in place.");
    expect(reportFileName("Acme Portal", new Date("2026-11-16T10:00:00Z"))).toBe("Acme-Portal-bid-estimation-report-2026-11-16.xlsx");
  });

  it("saves the bid's inputs in the report so it can be opened again with the same results", async () => {
    const timeline = await parseTimeline(await readFile(path.join(here, "fixtures", "timeline-template.xlsx")), "t.xlsx", config);
    timeline.lines = timeline.lines.map((l, i) => ({ ...l, capability: i % 2 ? "AI Adaptive" : "AI Native" }));
    const answers = Object.fromEntries(config.survey.map((q, i) => [q.id as QuestionId, { level: (i % 2 ? 2 : 1) as 1 | 2, source: "operator" as const }]));
    const input = {
      bidName: "Acme Portal", clientName: "Acme", context: "x".repeat(70_000), rfpFileNames: ["rfp.pdf"], contextFileNames: ["kickoff.pptx"],
      timeline, allowedModelIds: ["claude-opus-5"], allowedHarnessIds: ["aifactory-claude-code"], answers,
      overrides: { QA: 3 }, lineOverrides: { [timeline.lines[1].id]: 2.5 }, droppedLineIds: [timeline.lines[0].id], billing: "annual" as const, pricingPlan: "team" as const,
    };
    const buf = await buildReport(input, config, modelCatalog, new Date("2026-11-16T10:00:00Z"));
    const { bid, savedAt } = await readSavedBid(buf);
    expect(savedAt).toBe("2026-11-16T10:00:00.000Z");
    expect(bid).toEqual(input);
    // A report of the restored bid is the same report.
    const again = await buildReport(bid, config, modelCatalog, new Date("2026-11-16T10:00:00Z"));
    const sheet = async (b: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(b as unknown as ArrayBuffer);
      const ws = wb.getWorksheet("Summary")!;
      return ws.getRows(1, ws.rowCount)!.map((r) => JSON.stringify(r.values));
    };
    expect(await sheet(again)).toEqual(await sheet(buf));
  });

  it("refuses a workbook that is not one of its reports", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Sheet1").addRow(["hello"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(readSavedBid(buf)).rejects.toBeInstanceOf(SavedBidError);
  });
});
