/** Excel report (spec 8.2). Numbers are written as numbers; display rounding uses number formats. */
import ExcelJS from "exceljs";
import { calculate } from "./calc";
import { PLANS, safetyRange, weekFte } from "./pricing";
import { addSavedBidSheet } from "./savedBid";
import { questionLabel, surveyOrder } from "./survey";
import type { CalcInput, EstimationConfig, ModelEntry, PricingPlan, QuestionId } from "./types";

export interface ReportInput extends CalcInput {
  bidName: string;
  clientName: string;
  /** Free-text bid context from Bid Context & RFP. */
  context?: string;
  /** Claude plan used for the headline AI cost; defaults to Enterprise. */
  pricingPlan?: PricingPlan;
  /** Names of the RFP files, saved with the bid (the files themselves are never stored). */
  rfpFileNames?: string[];
  contextFileNames?: string[];
}

const PD = "#,##0.0";

function sumOf<K extends "seatMin" | "seatMax" | "usageMin" | "usageMax">(rows: Record<K, number>[], k: K): number {
  return rows.reduce((a, r) => a + r[k], 0);
}
const GAIN = '0.00"x"';
const USD = '"$"#,##0';
const FTE = "0.00";
const BRAND = "FF006EC7"; // adesso blue

function headerRow(ws: ExcelJS.Worksheet, values: (string | number)[]) {
  const row = ws.addRow(values);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF333333" } }));
  return row;
}

function boldRow(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.eachCell((c) => (c.border = { top: { style: "thin" } }));
}

function widths(ws: ExcelJS.Worksheet, w: number[]) {
  w.forEach((width, i) => (ws.getColumn(i + 1).width = width));
}

export { reportFileName } from "./fileName";

export async function buildReport(
  input: ReportInput,
  cfg: EstimationConfig,
  catalog: ModelEntry[],
  date = new Date(),
): Promise<Buffer> {
  const res = calculate(input, cfg, catalog);
  if (!res.ready) throw new Error(`Results are not available: ${res.missing.join(" ")}`);
  const t = res.aiTimeline!;
  const costs = res.costs!;
  const plan: PricingPlan = input.pricingPlan ?? "enterprise";
  const billing = input.billing ?? cfg.pricing.defaultBilling;
  const pct = Math.round(cfg.tokenCostMargin.share * 100);
  const entPct = Math.round(cfg.enterpriseTokenMargin.share * 100);
  const wb = new ExcelJS.Workbook();
  wb.created = date;

  // Summary
  const sum = wb.addWorksheet("Summary");
  widths(sum, [34, 40]);
  sum.addRow(["Bid Estimation Platform — estimation report"]).font = { bold: true, size: 14 };
  const kv: [string, string | number | Date, string?][] = [
    ["Bid name", input.bidName],
    ["Client", input.clientName],
    ["Date", date.toISOString().slice(0, 10)],
    ["Baseline PD", res.totals.fullBaselinePD, PD],
    ["AI-adjusted PD", res.totals.adjustedPD, PD],
    ["PD saved", res.totals.fullPdSaved, PD],
    ["Overall gain", res.totals.fullGain, GAIN],
    ["Baseline weeks", t.baselineWeeks],
    ["AI weeks", t.aiWeeks],
    ["AI duration set by", t.durationRule === "slowestLine"
      ? (() => { const l = res.lines.find((x) => x.line.id === t.slowestLineId); return l ? `Slowest delivery line: ${l.line.title} (${l.role}) at ${l.appliedGain.toFixed(2)}x` : ""; })()
      : `Effort-weighted gain of the delivery lines: ${t.effortGain.toFixed(2)}x; calendar compression ${t.durationGain.toFixed(2)}x`],
    ["Follow the project length", res.lines.filter((l) => l.followsProject).map((l) => l.line.title).join(", ") || "None"],
    ["Claude plan", costs[plan].label],
    ["Billing (Team and Individual)", billing === "annual" ? "Annual" : "Monthly"],
    ["AI cost (USD)", costs[plan].estimate, USD],
    [plan === "enterprise" ? `AI cost, token usage −${entPct}% (USD)` : `AI cost −${pct}% (USD)`, safetyRange(costs[plan], cfg).min, USD],
    [plan === "enterprise" ? `AI cost, token usage +${entPct}% (USD)` : `AI cost +${pct}% (USD)`, safetyRange(costs[plan], cfg).max, USD],
    ...PLANS.filter((p) => p !== plan).map(
      (p) => [`Alternative: ${costs[p].label} (USD)`, Math.round(costs[p].estimate).toLocaleString("en-US")] as [string, string],
    ),
    ["Best allowed model", res.modelInEffect.model?.name ?? "—"],
    ["Model tier", res.modelInEffect.tierLabel ?? "—"],
    ["Model factor M", res.modelInEffect.M, "0.00"],
    ["Harness in effect", res.harnessInEffect?.name ?? "—"],
    ["Harness factor H", res.H, "0.00"],
  ];
  for (const [k, v, fmt] of kv) {
    const row = sum.addRow([k, v]);
    row.getCell(1).font = { bold: true };
    if (fmt) row.getCell(2).numFmt = fmt;
    row.getCell(2).alignment = { horizontal: "left" };
  }
  sum.addRow([]);
  const warnings = [...(res.blockingWarning ? [res.blockingWarning] : []), ...res.warnings];
  const overrides = res.roles.filter((r) => r.overridden).map((r) => r.role);
  if (overrides.length) warnings.push(`Manual gain override applied to: ${overrides.join(", ")}.`);
  const droppedLines = (input.timeline?.lines ?? []).filter((l) => input.droppedLineIds?.includes(l.id));
  if (droppedLines.length) {
    const names = droppedLines.map((l) => (l.role ? `${l.title} (${l.role})` : l.title)).join(", ");
    warnings.push(`Dropped from the agentic process: ${names} (${Math.round(res.totals.droppedPD)} baseline PD the AI plan no longer needs: counted as saved in the Summary, left out of the role comparison, timeline and cost).`);
  }
  sum.addRow(["Warnings"]).font = { bold: true };
  if (warnings.length === 0) sum.addRow(["None"]);
  for (const w of warnings) sum.addRow([w]);

  // Role Comparison
  const rc = wb.addWorksheet("Role Comparison");
  widths(rc, [18, 12, 12, 12, 14, 14, 12, 12, 12, 12]);
  headerRow(rc, [
    "Role", "Baseline PD", "Complexity", "Potential", "Computed gain", "Applied gain", "Overridden",
    "Adjusted PD", "PD saved", "FTE-months",
  ]);
  for (const r of res.roles) {
    const row = rc.addRow([
      r.role, r.baselinePD, r.complexity, r.potential, r.computedGain, r.appliedGain, r.overridden ? "Yes" : "No",
      r.adjustedPD, r.pdSaved, r.fteMonths,
    ]);
    if (r.overridden) {
      row.getCell(6).font = { bold: true, color: { argb: BRAND } };
      row.getCell(7).font = { bold: true, color: { argb: BRAND } };
    }
  }
  boldRow(
    rc.addRow([
      "Total", res.totals.baselinePD, null, null, null, res.totals.overallGain, null,
      res.totals.adjustedPD, res.totals.pdSaved, res.totals.fteMonths,
    ]),
  );
  [PD, "0.000", GAIN, GAIN, GAIN, null, PD, PD, FTE].forEach((f, i) => f && (rc.getColumn(i + 2).numFmt = f));

  // Resource Lines
  const rl = wb.addWorksheet("Resource Lines");
  widths(rl, [16, 18, 22, 18, 14, 12, 12, 12, 12, 22]);
  headerRow(rl, ["Tech Domain", "Name", "Title", "Role", "Capability", "Baseline PD", "Active weeks", "Gain", "Adjusted PD", "Follows project length"]);
  for (const l of res.lines) {
    rl.addRow([l.line.techDomain, l.line.name, l.line.title, l.role, l.capability, l.baselinePD, l.activeWeeks, l.appliedGain, l.adjustedPD, l.followsProject ? "Yes" : "No"]);
  }
  boldRow(rl.addRow(["Total", null, null, null, null, res.totals.baselinePD, null, res.totals.overallGain, res.totals.adjustedPD]));
  rl.getColumn(6).numFmt = PD;
  rl.getColumn(8).numFmt = GAIN;
  rl.getColumn(9).numFmt = PD;

  // AI Timeline (template layout)
  const at = wb.addWorksheet("AI Timeline");
  const firstWeekCol = 6;
  const lastWeekCol = firstWeekCol + t.aiWeeks - 1;
  const totalCol = lastWeekCol + 1;
  widths(at, [5, 16, 18, 22, 18, ...Array(t.aiWeeks).fill(7), 10]);
  at.addRow([null, null, null, null, "Working days", ...Array(t.aiWeeks).fill(cfg.aiWeekWorkingDays)]);
  headerRow(at, ["#", "Tech Domain", "Name Surname", "Title", "Role", ...Array.from({ length: t.aiWeeks }, (_, i) => `W${i + 1}`), "Total"]);
  res.lines.forEach((l, i) => {
    const a = t.lines.find((x) => x.lineId === l.line.id);
    const weeks = Array.from({ length: t.aiWeeks }, (_, w) => (a && w >= a.startWeek && w < a.endWeek ? weekFte(a, w) : null));
    const row = at.addRow([i + 1, l.line.techDomain, l.line.name, l.line.title, l.role, ...weeks, null]);
    const r = row.number;
    const from = `${at.getColumn(firstWeekCol).letter}`;
    const to = `${at.getColumn(lastWeekCol).letter}`;
    row.getCell(totalCol).value = {
      formula: `SUMPRODUCT(${from}${r}:${to}${r},${from}$1:${to}$1)`,
      result: l.adjustedPD,
    };
  });
  const lastLineRow = 2 + res.lines.length;
  const totalRow = at.addRow(["", "Total"]);
  for (let c = firstWeekCol; c <= totalCol; c++) {
    const L = at.getColumn(c).letter;
    const result =
      c === totalCol
        ? res.totals.adjustedPD
        : t.lines.reduce((s, a) => s + weekFte(a, c - firstWeekCol), 0);
    totalRow.getCell(c).value = { formula: `SUM(${L}3:${L}${lastLineRow})`, result };
  }
  boldRow(totalRow);
  for (let c = firstWeekCol; c <= lastWeekCol; c++) at.getColumn(c).numFmt = FTE;
  at.getColumn(totalCol).numFmt = PD;
  at.getRow(1).numFmt = "0";

  // AI Cost: all three Claude plans
  const tc = wb.addWorksheet("AI Cost");
  widths(tc, [34, 30, 12, 16, 16, 16, 14, 14, 16, 16, 14, 14, 40]);
  tc.addRow(["Comparison"]).font = { bold: true };
  headerRow(tc, ["Plan", "Used for headline", "Peak people", "Seat person-months", "Estimate (USD)", "Total min (USD)", "Total max (USD)"]);
  for (const p of PLANS) {
    const row = tc.addRow([costs[p].label, p === plan ? "Yes" : "", costs[p].people, costs[p].seatMonths, costs[p].estimate, costs[p].min, costs[p].max]);
    [5, 6, 7].forEach((c) => (row.getCell(c).numFmt = USD));
    if (p === plan) row.font = { bold: true };
  }
  tc.addRow([
    `One row per staffing line. In each billing month (${cfg.pricing.weeksPerMonth} weeks of the AI timeline) a line needs its highest weekly AI FTE rounded up to whole people; seat person-months are those numbers summed.`,
  ]);
  for (const p of PLANS) {
    tc.addRow([]);
    tc.addRow([costs[p].label]).font = { bold: true };
    headerRow(tc, [
      "Role · staffing line", "Seat / plan", "Peak people", "Seat person-months", "Price per person-month min", "Price per person-month max",
      "Seats min", "Seats max", "Token usage min", "Token usage max", "Total min", "Total max", `People per month (M1–M${costs[p].months})`,
    ]);
    const first = tc.rowCount + 1;
    for (const r of costs[p].rows) {
      const row = tc.addRow([`${r.role} · ${r.title}`, r.detail, r.people, r.seatMonths, r.priceMin, r.priceMax, null, null, r.usageMin, r.usageMax, null, null, r.monthlyPeople.join(" ")]);
      const n = row.number;
      // Formulas so the calculation can be checked in Excel.
      row.getCell(7).value = { formula: `D${n}*E${n}`, result: r.seatMin };
      row.getCell(8).value = { formula: `D${n}*F${n}`, result: r.seatMax };
      row.getCell(11).value = { formula: `G${n}+I${n}`, result: r.min };
      row.getCell(12).value = { formula: `H${n}+J${n}`, result: r.max };
      for (let c = 5; c <= 12; c++) row.getCell(c).numFmt = USD;
    }
    const last = tc.rowCount;
    const tot = tc.addRow(["Total", null, costs[p].people, costs[p].seatMonths]);
    const sums: [number, number][] = [[7, sumOf(costs[p].rows, "seatMin")], [8, sumOf(costs[p].rows, "seatMax")], [9, sumOf(costs[p].rows, "usageMin")], [10, sumOf(costs[p].rows, "usageMax")], [11, costs[p].min], [12, costs[p].max]];
    for (const [c, result] of sums) {
      const col = String.fromCharCode(64 + c);
      tot.getCell(c).value = { formula: `SUM(${col}${first}:${col}${last})`, result };
      tot.getCell(c).numFmt = USD;
    }
    boldRow(tot);
    for (const n of costs[p].notes) tc.addRow([n]).font = { italic: true, color: { argb: "FF52514E" } };
  }
  tc.addRow([]);
  tc.addRow(["Lookup: Claude Team seat types"]).font = { bold: true };
  headerRow(tc, ["Role", "Seat type", "Annual billing (USD per person-month)", "Monthly billing (USD per person-month)"]);
  for (const role of cfg.roles) {
    const t = cfg.pricing.team.seatTypes[cfg.pricing.team.seatTypeByRole[role]];
    const row = tc.addRow([role, t.name, t.annualPerMonth, t.monthlyPerMonth]);
    [3, 4].forEach((c) => (row.getCell(c).numFmt = USD));
  }
  tc.addRow([]);
  tc.addRow(["Lookup: Claude Individual plan per role"]).font = { bold: true };
  headerRow(tc, ["Role", "Subscription", "Annual billing (USD per person-month)", "Monthly billing (USD per person-month)"]);
  for (const role of cfg.roles) {
    const s = cfg.pricing.individual.plans[cfg.pricing.individual.planByRole[role]];
    const row = tc.addRow([role, s.name, s.annualPerMonth, s.monthlyPerMonth]);
    [3, 4].forEach((c) => (row.getCell(c).numFmt = USD));
  }
  tc.addRow([]);
  tc.addRow(["Enterprise seat (USD per person-month)", cfg.pricing.enterprise.seatPerMonth]).getCell(2).numFmt = USD;
  tc.addRow([]);
  tc.addRow([`Token usage (Enterprise): seat person-months × token rate × person capability multiplier × (1 − AI saving), ±${entPct}%`]).font = { bold: true };
  const marginRow = tc.addRow(["Range around the estimate (±)", cfg.enterpriseTokenMargin.share]);
  marginRow.getCell(2).numFmt = "0%";
  const m = `$B$${marginRow.number}`;
  headerRow(tc, ["Role · staffing line", "Person capability", "Seat person-months", "Rate (USD/person-month)", "Multiplier", "AI saving", "Estimate (USD)", "Low (USD)", "High (USD)"]);
  for (const r of costs.enterprise.rows) {
    const row = tc.addRow([`${r.role} · ${r.title}`, r.capability, r.seatMonths, r.tokenRate, r.multiplier, r.aiSaving, null, null, null]);
    const n = row.number;
    row.getCell(7).value = { formula: `C${n}*D${n}*E${n}*(1-F${n})`, result: r.usage };
    row.getCell(8).value = { formula: `G${n}*(1-${m})`, result: r.usageMin };
    row.getCell(9).value = { formula: `G${n}*(1+${m})`, result: r.usageMax };
    [4, 7, 8, 9].forEach((c) => (row.getCell(c).numFmt = USD));
    row.getCell(5).numFmt = "0.00";
    row.getCell(6).numFmt = "0%";
  }

  // Inputs
  const inp = wb.addWorksheet("Inputs");
  widths(inp, [40, 24, 16, 22, 50, 22, 14, 60]);
  const context = (input.context ?? "").trim().slice(0, 20_000);
  if (context) {
    inp.addRow(["Bid context"]).font = { bold: true };
    const row = inp.addRow([context]);
    inp.mergeCells(row.number, 1, row.number, 8);
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
    row.height = Math.min(409, 15 * Math.max(2, Math.ceil(context.length / 180) + context.split("\n").length));
    inp.addRow([]);
  }
  inp.addRow(["Allowed models"]).font = { bold: true };
  headerRow(inp, ["Model", "Vendor (origin)", "Licence", "Tier", "Borderline", "Benchmark", "Score", "Notes"]);
  for (const id of input.allowedModelIds) {
    const m = catalog.find((x) => x.id === id);
    if (m) inp.addRow([m.name, `${m.vendor} (${m.origin})`, m.licence, m.tier, m.borderline ? "Yes" : "No", m.benchmark ?? "", m.score ?? "", m.notes]);
  }
  inp.addRow([]);
  inp.addRow(["Allowed harnesses"]).font = { bold: true };
  headerRow(inp, ["Harness", "Factor H"]);
  for (const id of input.allowedHarnessIds) {
    const h = cfg.harnesses.find((x) => x.id === id);
    if (h) inp.addRow([h.name, h.factor]);
  }
  inp.addRow([]);
  inp.addRow(["Complexity survey"]).font = { bold: true };
  headerRow(inp, ["Question", "Score", "Source", "Answer", "RFP / context excerpt"]);
  for (const q of surveyOrder(cfg)) {
    const a = input.answers[q.id as QuestionId];
    const level = a?.level ?? null;
    inp.addRow([
      `${questionLabel(cfg, q.id)} ${q.question}`,
      level == null ? null : cfg.levelScores.scores[level],
      a?.source ?? "",
      level == null ? "" : q.levels[level],
      a?.suggestion ? `${a.suggestion.excerpt} (${a.suggestion.location}; confidence ${a.suggestion.confidence})` : "",
    ]).getCell(2).numFmt = "0.000";
  }

  // Parameters
  const p = wb.addWorksheet("Parameters");
  widths(p, [28, ...cfg.roles.map(() => 16)]);
  p.addRow(["Scalars"]).font = { bold: true };
  for (const [k, v] of [
    ["PD_PER_MONTH", cfg.pdPerMonth], ["AI week working days", cfg.aiWeekWorkingDays],
  ] as const) p.addRow([k, v]);
  p.addRow([]);
  p.addRow(["Gain ranges per role"]).font = { bold: true };
  headerRow(p, ["Role", "Minimum gain (weak models only)", "Min potential (complexity 1)", "Max gain (complexity 0)"]);
  for (const r of cfg.roles) {
    const g = cfg.gainRanges[r];
    p.addRow([r, g.floor, g.minPotential, g.maxGain]);
  }
  p.addRow([]);
  p.addRow(["Weights matrix"]).font = { bold: true };
  headerRow(p, ["Question", ...cfg.roles]);
  for (const q of surveyOrder(cfg)) p.addRow([`${questionLabel(cfg, q.id)} ${q.question}`, ...cfg.roles.map((r) => cfg.weights[q.id][r])]);
  p.addRow([]);
  p.addRow(["Model tier factors (M)"]).font = { bold: true };
  for (const [k, v] of Object.entries(cfg.modelTierFactors)) p.addRow([k, v]);
  p.addRow([]);
  p.addRow(["Harness factors (H)"]).font = { bold: true };
  for (const h of cfg.harnesses) p.addRow([h.name, h.factor]);
  p.addRow([]);
  p.addRow(["Person factors (P)"]).font = { bold: true };
  for (const [k, v] of Object.entries(cfg.personFactors)) p.addRow([k, v]);
  p.addRow([]);
  p.addRow(["Calibration"]).font = { bold: true };
  p.addRow(["AI overhead on computed gains (review, rework, coordination)", cfg.aiOverhead?.share ?? 0]).getCell(2).numFmt = "0%";
  p.addRow(["AI duration rule", cfg.aiDurationRule?.rule ?? "effortWeighted"]);
  p.addRow(["Calendar elasticity (calendar shrinks by gain ^ this)", cfg.aiDurationRule?.calendarElasticity?.value ?? 1]);
  p.addRow(["AI plan FTE rounded up to steps of", cfg.fteRounding?.step ?? 0]).getCell(2).numFmt = "0%";
  p.addRow(["AI plan FTE at least", cfg.fteRounding?.min ?? 0]).getCell(2).numFmt = "0%";
  p.addRow([]);
  p.addRow(["Claude plan prices (USD per seat or person per month)"]).font = { bold: true };
  const pr = cfg.pricing;
  p.addRow(["Enterprise seat", pr.enterprise.seatPerMonth]);
  for (const st of Object.values(pr.team.seatTypes)) p.addRow([`Team ${st.name}, annual / monthly billing`, st.annualPerMonth, st.monthlyPerMonth]);
  for (const s of Object.values(pr.individual.plans)) p.addRow([`Individual ${s.name}, annual / monthly billing`, s.annualPerMonth, s.monthlyPerMonth]);
  p.addRow(["Billing used", billing]);
  for (const r of cfg.roles) p.addRow([`Individual plan for ${r}`, pr.individual.plans[pr.individual.planByRole[r]].name]);
  p.addRow(["Weeks per month (seat billing)", pr.weeksPerMonth]);
  p.addRow([]);
  p.addRow(["Enterprise token rates per role"]).font = { bold: true };
  headerRow(p, ["Role", "USD per seat person-month"]);
  for (const r of cfg.roles) p.addRow([r, cfg.tokenRates[r]]);
  p.addRow(["Range around the Enterprise token usage (±)", cfg.enterpriseTokenMargin.share]).getCell(2).numFmt = "0%";
  for (const [cap, m] of Object.entries(cfg.capabilityTokenMultiplier)) p.addRow([`Token rate multiplier: ${cap}`, m]);
  p.addRow(["Safety range on Team and Individual (±)", cfg.tokenCostMargin.share]).getCell(2).numFmt = "0%";

  // The inputs, hidden, so the report can be opened in the app again (lib/savedBid.ts).
  addSavedBidSheet(wb, {
    bidName: input.bidName,
    clientName: input.clientName,
    context: input.context ?? "",
    rfpFileNames: input.rfpFileNames ?? [],
    contextFileNames: input.contextFileNames ?? [],
    timeline: input.timeline,
    allowedModelIds: input.allowedModelIds,
    allowedHarnessIds: input.allowedHarnessIds,
    answers: input.answers,
    overrides: input.overrides,
    lineOverrides: input.lineOverrides ?? {},
    droppedLineIds: input.droppedLineIds ?? [],
    billing,
    pricingPlan: plan,
  }, date);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
