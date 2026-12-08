import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { calculate, staffLine, NO_MODEL_WARNING } from "../lib/calc";
import { weekFte } from "../lib/pricing";
import { config, modelCatalog } from "../lib/config";
import { proposeRole } from "../lib/roleMapping";
import { parseTimeline, TimelineParseError } from "../lib/timelineParser";
import type { CalcInput, Capability, EstimationConfig, Level, QuestionId, Role, Timeline } from "../lib/types";

/**
 * The spec's worked example (section 11) and boundary checks assume one gain range for every role:
 * floor 1.5x, 10x at complexity 0, 2x at complexity 1. They verify the formula with those values;
 * the shipped config uses per-role ranges instead (see gain-ranges.test.ts).
 */
const specCfg: EstimationConfig = {
  ...config,
  // The midpoints of the spec's token rate ranges (spec 9.2), per seat person-month, with no capability multiplier.
  tokenRates: {
    "Agentic SDLC Architect": 2500, "Agentic Full Stack Engineer": 1500, QA: 1500,
    RE: 2000, "UX-UI": 750, DevOps: 1500, "Delivery Manager": 450,
  },
  enterpriseTokenMargin: { share: 0.3 },
  capabilityTokenMultiplier: { "AI Native": 1, "AI Adaptive": 1 },
  // The spec's worked example predates level-of-effort lines: every line sets the AI duration.
  followsProject: { roles: [], titleContains: [] },
  // The spec's worked example: the slowest delivery line sets the AI duration (spec 6.7).
  aiDurationRule: { rule: "slowestLine", calendarElasticity: { value: 1 } },
  // The spec's gains have no AI overhead.
  aiOverhead: { share: 0 },
  // The spec's FTEs are not rounded to staffable figures.
  fteRounding: { step: 0, min: 0 },
  gainRanges: Object.fromEntries(config.roles.map((r) => [r, { floor: 1.5, minPotential: 2, maxGain: 10 }])) as EstimationConfig["gainRanges"],
  // The spec's person factors (AI Adaptive 0.6); the shipped config is more cautious.
  personFactors: { "AI Native": 1, "AI Adaptive": 0.6 },
  // The spec scores each level as level / 3.
  levelScores: { scores: [0, 1 / 3, 2 / 3, 1] },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures", "timeline-template.xlsx");

let template: Timeline;

beforeAll(async () => {
  template = await parseTimeline(await readFile(fixture), "timeline-template.xlsx", config);
});

function answersAll(levels: Level[]): CalcInput["answers"] {
  const a: CalcInput["answers"] = {};
  levels.forEach((level, i) => (a[`Q${i + 1}` as QuestionId] = { level, source: "operator" }));
  return a;
}

/** Spec section 11 inputs. */
function workedExample(): CalcInput {
  const timeline: Timeline = {
    ...template,
    lines: template.lines.map((l) => ({
      ...l,
      capability: l.techDomain === "Mobile" && l.title === "Sr AI Native Dev" ? "AI Adaptive" : "AI Native",
    })),
  };
  return {
    timeline,
    allowedModelIds: ["claude-opus-5"],
    allowedHarnessIds: ["aifactory-claude-code"],
    // Q1 2/3, Q2 2/3, Q3 2/3, Q4 2/3, Q5 1/3, Q6 0, Q7 1/3, Q8 1/3, Q9 1/3, Q10 0, Q11 1/3, Q12 2/3
    answers: answersAll([2, 2, 2, 2, 1, 0, 1, 1, 1, 0, 1, 2]),
    overrides: {},
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

describe("timeline parser (spec 5.2 reference check)", () => {
  it("parses 11 lines, 28 weeks and 1,610 PD despite the template's bugs", () => {
    expect(template.lines).toHaveLength(11);
    expect(template.workingDays).toHaveLength(28);
    expect(template.warnings).toEqual([]);
    const pd = template.lines.reduce(
      (a, l) => a + l.fte.reduce((s, f, i) => s + f * template.workingDays[i], 0),
      0,
    );
    expect(pd).toBe(1610);
  });

  it("proposes the expected role for every line", () => {
    const byRole: Partial<Record<Role, number>> = {};
    for (const l of template.lines) {
      const pd = l.fte.reduce((s, f, i) => s + f * template.workingDays[i], 0);
      byRole[l.role!] = (byRole[l.role!] ?? 0) + pd;
    }
    expect(byRole).toEqual({
      "Delivery Manager": 140,
      RE: 240,
      QA: 200,
      "UX-UI": 260,
      "Agentic SDLC Architect": 280,
      "Agentic Full Stack Engineer": 420,
      DevOps: 70,
    });
  });

  it("rejects a non-xlsx file", async () => {
    await expect(parseTimeline(Buffer.from("not excel"), "x.xlsx", config)).rejects.toBeInstanceOf(TimelineParseError);
  });
});

describe("role mapping", () => {
  it.each([
    ["Senior DevOps Engineer", "DevOps"],
    ["Solution Architect", "Agentic SDLC Architect"],
    ["Backend Engineer", "Agentic Full Stack Engineer"],
    ["Test Automation", "QA"],
    ["BA", "RE"],
    ["Senior BA", "RE"],
    ["Database Specialist", null],
    ["Business Analyst", "RE"],
    ["UI Designer", "UX-UI"],
    ["Project Manager", "Delivery Manager"],
    ["Scrum Master", null],
  ])("%s -> %s", (title, role) => {
    expect(proposeRole(title, config.roleMapping)).toBe(role);
  });
});

describe("worked example (spec 11)", () => {
  const expected: Record<Role, [number, number, number, number, number, number]> = {
    // baselinePD, C, potential, roleGain, adjustedPD, fteMonths
    "Delivery Manager": [140, 0.479, 4.62, 4.62, 30.3, 1.51],
    RE: [240, 0.456, 4.8, 4.8, 50.0, 2.5],
    QA: [200, 0.487, 4.57, 4.57, 43.8, 2.19],
    "UX-UI": [260, 0.333, 5.85, 5.85, 44.5, 2.22],
    "Agentic SDLC Architect": [280, 0.427, 5.03, 5.03, 55.6, 2.78],
    "Agentic Full Stack Engineer": [420, 0.395, 5.29, 4.52, 93.0, 4.65],
    DevOps: [70, 0.433, 4.98, 4.98, 14.1, 0.7],
  };

  it("produces the expected role table", () => {
    const res = calculate(workedExample(), specCfg, modelCatalog);
    expect(res.ready).toBe(true);
    expect(res.modelInEffect.M).toBe(1);
    expect(res.H).toBe(1);
    for (const r of res.roles) {
      const [bpd, c, pot, gain, adj, fm] = expected[r.role];
      expect(r.baselinePD).toBe(bpd);
      expect(r3(r.complexity)).toBe(c);
      expect(r2(r.potential)).toBe(pot);
      expect(r2(r.appliedGain)).toBe(gain);
      expect(r1(r.adjustedPD)).toBe(adj);
      expect(r2(r.fteMonths)).toBe(fm);
    }
  });

  it("produces the expected totals", () => {
    const { totals } = calculate(workedExample(), specCfg, modelCatalog);
    expect(totals.baselinePD).toBe(1610);
    expect(r1(totals.adjustedPD)).toBe(331.2);
    expect(r2(totals.overallGain)).toBe(4.86);
  });

  it("explains the Dev gain via the AI Adaptive mobile line", () => {
    const res = calculate(workedExample(), specCfg, modelCatalog);
    const dev = res.lines.filter((l) => l.role === "Agentic Full Stack Engineer").map((l) => r2(l.appliedGain));
    expect(dev).toEqual([5.29, 5.29, 3.78]);
  });

  it("produces the expected AI timeline", () => {
    const res = calculate(workedExample(), specCfg, modelCatalog);
    const t = res.aiTimeline!;
    expect(t.baselineWeeks).toBe(28);
    expect(t.aiWeeks).toBe(8);
    const rows = res.lines.map((l) => {
      const a = t.lines.find((x) => x.lineId === l.line.id)!;
      return [l.line.techDomain, l.line.title, r2(l.avgBaselineFte), `W${a.startWeek + 1}–W${a.endWeek}`, r1(a.adjustedPD), r2(a.fte)];
    });
    expect(rows).toEqual([
      ["Management", "Delivery Manager", 1, "W1–W8", 30.3, 0.76],
      ["BA/QA", "BA", 1.71, "W1–W8", 50.0, 1.25],
      ["BA/QA", "Quality Assurance", 1.67, "W2–W8", 43.8, 1.25],
      ["UX/UI", "UX Designer", 1, "W1–W8", 23.9, 0.6],
      ["UX/UI", "UI Designer", 1, "W2–W8", 20.5, 0.59],
      ["BE", "Arch", 1, "W1–W8", 27.8, 0.7],
      ["BE", "Sr AI Native Dev", 1, "W2–W8", 22.7, 0.65],
      ["FE", "Sr AI Native Dev", 1, "W2–W8", 22.7, 0.65],
      ["Mobile", "Arch", 1, "W1–W8", 27.8, 0.7],
      ["Mobile", "Sr AI Native Dev", 1.5, "W2–W8", 47.7, 1.36],
      ["DevOps", "DevOps", 0.5, "W1–W8", 14.1, 0.35],
    ]);
    // AI timeline PD equals adjusted PD, and AI FTE never exceeds average baseline FTE.
    const aiPd = t.lines.reduce((a, l) => a + l.fte * l.weeks * 5, 0);
    expect(aiPd).toBeCloseTo(res.totals.adjustedPD, 9);
    for (const l of res.lines) {
      const a = t.lines.find((x) => x.lineId === l.line.id)!;
      expect(a.fte).toBeLessThanOrEqual(l.avgBaselineFte + 1e-9);
    }
  });
});

describe("boundary checks (spec 11)", () => {
  const allNative = (): CalcInput => ({
    ...workedExample(),
    timeline: { ...template, lines: template.lines.map((l) => ({ ...l, capability: "AI Native" as const })) },
  });

  it("all level 0, M = H = P = 1 gives 10.00 everywhere", () => {
    const res = calculate({ ...allNative(), answers: answersAll(Array(12).fill(0)) }, specCfg, modelCatalog);
    for (const r of res.roles) expect(r2(r.appliedGain)).toBe(10);
  });

  it("all level 1, M = H = P = 1 gives 2.00 everywhere", () => {
    const res = calculate({ ...allNative(), answers: answersAll(Array(12).fill(3)) }, specCfg, modelCatalog);
    for (const r of res.roles) expect(r2(r.appliedGain)).toBe(2);
  });

  it("M = 0 gives 1.50 everywhere with the blocking warning", () => {
    const res = calculate({ ...allNative(), allowedModelIds: ["gpt-5.2", "jais-2"] }, specCfg, modelCatalog);
    expect(res.modelInEffect.M).toBe(0);
    expect(res.blockingWarning).toBe(NO_MODEL_WARNING);
    for (const r of res.roles) expect(r2(r.appliedGain)).toBe(1.5);
  });
});

describe("inputs in effect and overrides", () => {
  it("uses the best model tier and the best harness", () => {
    const base = workedExample();
    let res = calculate({ ...base, allowedModelIds: ["gpt-5", "claude-opus-4.5"] }, specCfg, modelCatalog);
    expect(res.modelInEffect.M).toBe(0.85);
    expect(res.modelInEffect.model?.id).toBe("claude-opus-4.5");
    res = calculate({ ...base, allowedModelIds: ["gpt-5"], allowedHarnessIds: ["chat-only", "copilot"] }, specCfg, modelCatalog);
    expect(res.modelInEffect.M).toBe(0.5);
    expect(res.H).toBe(0.75);
  });

  it("an override replaces every line's gain for that role and drives the AI timeline", () => {
    const res = calculate({ ...workedExample(), overrides: { "Agentic Full Stack Engineer": 2.5 } }, specCfg, modelCatalog);
    const dev = res.roles.find((r) => r.role === "Agentic Full Stack Engineer")!;
    expect(dev.overridden).toBe(true);
    expect(dev.appliedGain).toBeCloseTo(2.5, 12);
    expect(r2(dev.computedGain)).toBe(4.52);
    expect(dev.adjustedPD).toBeCloseTo(420 / 2.5, 9);
    expect(res.aiTimeline!.slowestGain).toBe(2.5);
    expect(res.aiTimeline!.durationGain).toBe(2.5);
    expect(res.aiTimeline!.aiWeeks).toBe(Math.ceil(28 / 2.5));
  });

  it("is not ready until every precondition is met", () => {
    const base = workedExample();
    const res = calculate(
      {
        ...base,
        allowedHarnessIds: [],
        answers: { ...base.answers, Q3: undefined },
        timeline: { ...base.timeline!, lines: base.timeline!.lines.map((l, i) => (i === 0 ? { ...l, capability: null } : l)) },
      },
      config,
      modelCatalog,
    );
    expect(res.ready).toBe(false);
    expect(res.missing).toHaveLength(3);
    expect(res.roles).toEqual([]);
  });

  it("recalculates well under 200 ms", () => {
    const input = workedExample();
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) calculate(input, specCfg, modelCatalog);
    expect((performance.now() - t0) / 100).toBeLessThan(200);
  });
});

describe("model catalog (adFactory Model Comparison study)", () => {
  it("has the study's tiers and borderline flags", () => {
    const count = (tier: string) => modelCatalog.filter((m) => m.tier === tier).length;
    expect([count("AI Native"), count("AI Assisted"), count("Not Recommended"), count("Unproven")]).toEqual([25, 12, 10, 7]);
    const borderlineNative = modelCatalog.filter((m) => m.tier === "AI Native" && m.borderline).map((m) => m.id);
    expect(borderlineNative.sort()).toEqual(["claude-opus-4.5", "glm-5.2"]);
    // The study puts gemini-3.1-pro at the AI Native bar on one benchmark but says to treat it as AI Assisted.
    expect(modelCatalog.find((m) => m.id === "gemini-3.1-pro")?.tier).toBe("AI Assisted");
    expect(calculate({ ...workedExample(), allowedModelIds: ["gemini-3.1-pro"] }, specCfg, modelCatalog).modelInEffect.M).toBe(0.5);
    // Every non-Unproven model carries the benchmark score that placed it.
    for (const m of modelCatalog) if (m.tier !== "Unproven") expect(m.score).toBeTruthy();
  });
});

describe("AI cost by Claude plan (worked example: 8 AI weeks)", () => {
  // One row per staffing line: ceil(the line's AI FTE) per billing month. Weekly AI FTE:
  // DM 0.76 -> 1, RE 1.25 -> 2, QA 1.25 -> 2, UX 0.60 -> 1, UI 0.59 -> 1, Arch 0.70 -> 1 (x2),
  // Dev 0.65 -> 1, 0.65 -> 1, 1.36 -> 2, DevOps 0.35 -> 1 = 14 people.
  // 8 AI weeks = 2 billing months, every line busy in both, so 28 seat person-months.
  it("has one row per staffing line, in the staffing order", () => {
    const res = calculate(workedExample(), specCfg, modelCatalog);
    for (const p of ["enterprise", "team", "individual"] as const) {
      expect(res.costs![p].rows.map((r) => r.lineId)).toEqual(workedExample().timeline!.lines.map((l) => l.id));
    }
  });

  it("counts people and seat-months per line from the AI timeline", () => {
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    expect(costs!.team.people).toBe(14);
    expect(costs!.team.seatMonths).toBe(28);
    expect(costs!.team.months).toBe(2);
    expect(costs!.team.rows.filter((r) => r.role === "Agentic Full Stack Engineer").map((r) => r.monthlyPeople)).toEqual([[1, 1], [1, 1], [2, 2]]);
  });

  it("Enterprise token usage per line = seat person-months × token rate × multiplier × (1 − AI saving), ±30%", () => {
    const res = calculate(workedExample(), specCfg, modelCatalog);
    for (const r of res.costs!.enterprise.rows) {
      const l = res.lines.find((x) => x.line.id === r.lineId)!;
      // The AI saving is the line's human effort saving.
      expect(r.aiSaving).toBeCloseTo(1 - l.adjustedPD / l.baselinePD, 12);
      expect(r.usage).toBeCloseTo(r.seatMonths * specCfg.tokenRates[r.role] * r.multiplier * (1 - r.aiSaving), 9);
      expect(r.usageMin).toBeCloseTo(r.usage * 0.7, 9);
      expect(r.usageMax).toBeCloseTo(r.usage * 1.3, 9);
    }
  });

  it("Enterprise = $20 per seat-month plus token usage after the AI saving, as a range", () => {
    // Every line saves 1 − 1/gain of its effort (gains 4.5x–5.9x here, so about 78–83%); tokens shrink by the same share.
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    const tokens = costs!.enterprise.rows.reduce((a, r) => a + r.usage, 0);
    expect(costs!.enterprise.estimate).toBeCloseTo(28 * 20 + tokens, 9);
    // Seats are fixed; only the token usage gets the ±30% range.
    expect(costs!.enterprise.min).toBeCloseTo(28 * 20 + tokens * 0.7, 9);
    expect(costs!.enterprise.max).toBeCloseTo(28 * 20 + tokens * 1.3, 9);
    // Without the saving the tokens would be 42,900 (the midpoint of 30,600 – 55,200); with it about a fifth of that.
    expect(tokens).toBeGreaterThan(42900 * 0.15);
    expect(tokens).toBeLessThan(42900 * 0.25);
  });

  it("Team uses Standard seats for DM and UX-UI and Premium for the rest, one figure at monthly billing", () => {
    // Standard: DM 2 + UX-UI 4 = 6 seat-months; Premium: RE 4 + QA 4 + Architect 4 + Dev 8 + DevOps 2 = 22.
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    expect(costs!.team.estimate).toBe(6 * 25 + 22 * 125);
    expect(costs!.team.min).toBe(costs!.team.max);
    expect(costs!.team.rows.find((r) => r.role === "RE")!.detail).toMatch(/Premium/);
    expect(costs!.team.rows.find((r) => r.role === "UX-UI")!.detail).toMatch(/Standard/);
  });

  it("Individual = Pro for DM, Ultra for Architect and Dev, Max for the other roles: one exact figure", () => {
    // Pro: DM 2 × $20; Max: RE 4 + QA 4 + UX-UI 4 + DevOps 2 = 14 × $100; Ultra: Architect 4 + Dev 8 = 12 × $200.
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    expect(costs!.individual.estimate).toBe(2 * 20 + 14 * 100 + 12 * 200);
    expect(costs!.individual.min).toBe(costs!.individual.max);
    expect(costs!.individual.rows.find((r) => r.role === "Delivery Manager")!.detail).toBe("Pro");
    expect(costs!.individual.rows.find((r) => r.role === "Agentic Full Stack Engineer")!.detail).toBe("Ultra");
    expect(costs!.individual.rows.find((r) => r.role === "QA")!.detail).toBe("Max");
  });

  it("AI Adaptive lines pay the role's token rate × 1.25 with the shipped multipliers", () => {
    const at = (cap: Capability) => {
      const ex = workedExample();
      const tl = { ...ex.timeline!, lines: ex.timeline!.lines.map((l) => ({ ...l, capability: cap })) };
      // Same gains for both, so only the token rates differ.
      return calculate({ ...ex, timeline: tl }, { ...config, personFactors: { "AI Native": 1, "AI Adaptive": 1 } }, modelCatalog);
    };
    const native = at("AI Native");
    const adaptive = at("AI Adaptive");
    const n = native.costs!.enterprise.rows;
    const a = adaptive.costs!.enterprise.rows;
    n.forEach((nr, i) => {
      expect(nr.multiplier).toBe(1);
      expect(a[i].multiplier).toBe(1.25);
      expect(a[i].seatMonths).toBe(nr.seatMonths);
      expect(a[i].usage, nr.title).toBeCloseTo(nr.usage * 1.25, 9);
    });
  });

  it("annual billing uses the annual prices for every role in Team and Individual, and leaves Enterprise alone", () => {
    const monthly = calculate(workedExample(), specCfg, modelCatalog).costs!;
    const annual = calculate({ ...workedExample(), billing: "annual" }, specCfg, modelCatalog).costs!;
    expect(annual.team.estimate).toBe(6 * 20 + 22 * 100);
    expect(annual.individual.estimate).toBe(2 * 17 + 14 * 100 + 12 * 200);
    expect(annual.enterprise.estimate).toBe(monthly.enterprise.estimate);
  });

  it("shows a ±20% safety range around every plan's single figure", async () => {
    const { safetyRange } = await import("../lib/pricing");
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    expect(safetyRange(costs!.individual, specCfg).min).toBeCloseTo(3840 * 0.8, 9);
    expect(safetyRange(costs!.individual, specCfg).max).toBeCloseTo(3840 * 1.2, 9);
    expect(safetyRange(costs!.team, specCfg).min).toBeCloseTo(2900 * 0.8, 9);
    expect(safetyRange(costs!.enterprise, specCfg)).toEqual({ min: costs!.enterprise.min, max: costs!.enterprise.max });
  });

  it("notes Enterprise's 20-seat minimum when the project uses fewer seats", () => {
    const { costs } = calculate(workedExample(), specCfg, modelCatalog);
    expect(costs!.enterprise.notes.some((n) => n.includes("20-seat minimum"))).toBe(true);
  });

  it("has no costs until results are ready", () => {
    expect(calculate({ ...workedExample(), allowedHarnessIds: [] }, specCfg, modelCatalog).costs).toBeNull();
  });
});

describe("seats per staffing line", () => {
  it("counts each line on its own and follows the need month by month", async () => {
    const { lineSeats } = await import("../lib/pricing");
    const line = (id: string, role: "Agentic Full Stack Engineer" | "QA") => ({ line: { id }, role }) as unknown as import("../lib/calc").LineResult;
    const timeline = {
      baselineWeeks: 12, slowestGain: 1.5, slowestLineId: null, durationRule: "slowestLine" as const, effortGain: 1.5, durationGain: 1.5, aiWeeks: 12,
      lines: [
        { lineId: "a", startWeek: 0, endWeek: 12, weeks: 12, fte: 0.6, adjustedPD: 36, requiredPD: 36 },
        { lineId: "b", startWeek: 0, endWeek: 4, weeks: 4, fte: 1.2, adjustedPD: 24, requiredPD: 24 }, // only month 1
        { lineId: "c", startWeek: 8, endWeek: 9, weeks: 1, fte: 0.3, adjustedPD: 1.5, requiredPD: 1.5 }, // QA, one week in month 3
      ],
    };
    const seats = lineSeats([line("a", "Agentic Full Stack Engineer"), line("b", "Agentic Full Stack Engineer"), line("c", "QA")], timeline, specCfg);
    expect(seats.map((s) => s.lineId)).toEqual(["a", "b", "c"]);
    expect(seats[0].monthly).toEqual([1, 1, 1]);
    expect(seats[1].monthly).toEqual([2, 0, 0]);
    expect(seats[1].people).toBe(2);
    expect(seats[1].seatMonths).toBe(2);
    expect(seats[2].monthly).toEqual([0, 0, 1]);
  });
});

describe("lines that follow the project length (level of effort)", () => {
  // 10 baseline weeks; the Delivery Manager and Scrum Master run the whole project, Dev and QA deliver.
  function lofInput(overrides: CalcInput["overrides"] = {}, dmFollows?: boolean): CalcInput {
    // dmFollows: a per-line choice as an earlier version saved it; it is ignored now.
    const line = (id: string, title: string, role: Role) => ({
      id, row: 4, techDomain: "", name: "", title, role, capability: "AI Native" as Capability, fte: new Array(10).fill(1),
      ...(id === "dm" && dmFollows != null ? { followsProject: dmFollows } : {}),
    });
    return {
      timeline: { fileName: "t.xlsx", workingDays: new Array(10).fill(5), warnings: [], lines: [
        line("dm", "Delivery Manager", "Delivery Manager"),
        line("sm", "Scrum Master", "RE"),
        line("dev", "Developer", "Agentic Full Stack Engineer"),
        line("qa", "QA Engineer", "QA"),
      ] },
      allowedModelIds: ["claude-opus-5"],
      allowedHarnessIds: ["aifactory-claude-code"],
      answers: answersAll([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
      overrides,
    };
  }

  it("matches the Delivery Manager by role and the Scrum Master by title", () => {
    const res = calculate(lofInput(), config, modelCatalog);
    const f = Object.fromEntries(res.lines.map((l) => [l.line.id, l.followsProject]));
    expect(f).toEqual({ dm: true, sm: true, dev: false, qa: false });
  });

  it("sets the AI duration from the slowest delivery line under the slowestLine rule, not the level-of-effort lines", () => {
    const res = calculate(lofInput(), { ...config, aiDurationRule: { rule: "slowestLine" } }, modelCatalog);
    const dev = res.lines.find((l) => l.line.id === "dev")!;
    const qa = res.lines.find((l) => l.line.id === "qa")!;
    const slowest = Math.min(dev.appliedGain, qa.appliedGain);
    expect(res.aiTimeline!.aiWeeks).toBe(Math.ceil(10 / slowest - 1e-9));
    expect(res.lines.find((l) => l.line.id === res.aiTimeline!.slowestLineId)!.followsProject).toBe(false);
  });

  it("sets the AI duration from the delivery lines' effort-weighted gain by default", () => {
    const res = calculate(lofInput(), config, modelCatalog);
    const delivery = res.lines.filter((l) => !l.followsProject);
    // The duration uses the effort the gains require, before FTE rounding.
    const g = delivery.reduce((a, l) => a + l.baselinePD, 0) / delivery.reduce((a, l) => a + l.requiredPD, 0);
    expect(res.aiTimeline!.durationRule).toBe("effortWeighted");
    // The calendar shrinks by gain ^ calendarElasticity.
    const cal = Math.pow(g, config.aiDurationRule.calendarElasticity!.value);
    expect(res.aiTimeline!.durationGain).toBeCloseTo(cal, 12);
    expect(res.aiTimeline!.aiWeeks).toBe(Math.ceil(10 / cal - 1e-9));
  });

  it("does not let a small slow line stretch the plan: it gets more people in its window instead", () => {
    // The bug report: UX-UI with 10 PD over 4 weeks, overridden to 1.4x, stretched a 27-week plan to 20 weeks.
    const ex = workedExample();
    const ux = ex.timeline!.lines.find((l) => l.role === "UX-UI")!;
    const slow = calculate({ ...ex, overrides: { "UX-UI": 1.1 } }, config, modelCatalog);
    const old = calculate({ ...ex, overrides: { "UX-UI": 1.1 } }, { ...config, aiDurationRule: { rule: "slowestLine" } }, modelCatalog);
    // The old rule stretches 28 weeks to about 26; the weighted rule keeps the plan far shorter.
    expect(old.aiTimeline!.aiWeeks).toBeGreaterThanOrEqual(25);
    expect(slow.aiTimeline!.aiWeeks).toBeLessThanOrEqual(old.aiTimeline!.aiWeeks * 0.7);
    const a = slow.aiTimeline!.lines.find((x) => x.lineId === ux.id)!;
    expect(a.requiredPD).toBeCloseTo(slow.lines.find((l) => l.line.id === ux.id)!.baselinePD / 1.1, 9);
    expect(a.adjustedPD).toBeCloseTo(a.fte * a.weeks * config.aiWeekWorkingDays, 9);
  });

  it("keeps level-of-effort lines at their baseline staffing for the AI duration", () => {
    const res = calculate(lofInput(), config, modelCatalog);
    const weeks = res.aiTimeline!.aiWeeks;
    for (const id of ["dm", "sm"]) {
      const l = res.lines.find((x) => x.line.id === id)!;
      expect(l.adjustedPD).toBeCloseTo(50 * (weeks / 10), 9); // 1 FTE x 5 days x AI weeks
      expect(res.aiTimeline!.lines.find((x) => x.lineId === id)!.fte).toBeCloseTo(1, 9);
    }
    expect(res.roles.find((r) => r.role === "Delivery Manager")!.followsProject).toBe(true);
    expect(res.roles.find((r) => r.role === "RE")!.followsProject).toBe(true);
  });

  it("ignores gain overrides on level-of-effort lines", () => {
    const a = calculate(lofInput(), config, modelCatalog);
    const b = calculate(lofInput({ "Delivery Manager": 1.0 }), config, modelCatalog);
    expect(b.lines.find((l) => l.line.id === "dm")!.adjustedPD).toBeCloseTo(a.lines.find((l) => l.line.id === "dm")!.adjustedPD, 9);
    expect(b.roles.find((r) => r.role === "Delivery Manager")!.overridden).toBe(false);
  });

  it("ignores a per-line choice saved by an earlier version: the config rule decides", () => {
    const res = calculate(lofInput({}, false), config, modelCatalog);
    expect(res.lines.find((l) => l.line.id === "dm")!.followsProject).toBe(true);
  });
});

describe("roles in the cost tables", () => {
  const input = (o: Partial<CalcInput> = {}): CalcInput => ({ ...workedExample(), ...o });
  const lines = () => workedExample().timeline!.lines;
  it("lists exactly the staffing's lines, by role, with no row for a role the staffing does not use", () => {
    const tl: Timeline = { ...template, lines: lines().filter((l) => l.role !== "Agentic SDLC Architect" && l.role !== "QA") };
    const r = calculate(input({ timeline: tl }), config, modelCatalog);
    for (const p of ["enterprise", "team", "individual"] as const) {
      expect(r.costs![p].rows.map((x) => x.role)).toEqual(tl.lines.map((l) => l.role));
    }
  });

  it("drops one line and keeps the other lines of its role", () => {
    const devs = lines().filter((l) => l.role === "Agentic Full Stack Engineer");
    expect(devs.length).toBeGreaterThan(1);
    const base = calculate(input(), config, modelCatalog);
    const r = calculate(input({ droppedLineIds: [devs[0].id] }), config, modelCatalog);
    expect(r.ready).toBe(true);
    expect(r.lines.map((l) => l.line.id)).not.toContain(devs[0].id);
    expect(r.lines.filter((l) => l.role === "Agentic Full Stack Engineer")).toHaveLength(devs.length - 1);
    const dropped = base.lines.find((l) => l.line.id === devs[0].id)!.baselinePD;
    expect(r.totals.droppedPD).toBeCloseTo(dropped);
    expect(r.totals.baselinePD).toBeCloseTo(base.totals.baselinePD - dropped);
    // The headline compares against the whole baseline: the dropped line counts as saved.
    expect(r.totals.fullBaselinePD).toBeCloseTo(base.totals.baselinePD);
    expect(r.totals.fullPdSaved).toBeCloseTo(base.totals.baselinePD - r.totals.adjustedPD);
    expect(r.totals.fullGain).toBeCloseTo(base.totals.baselinePD / r.totals.adjustedPD);
    expect(r.totals.fullGain).toBeGreaterThan(r.totals.overallGain);
    for (const p of ["enterprise", "team", "individual"] as const) {
      expect(r.costs![p].rows.map((x) => x.lineId)).not.toContain(devs[0].id);
    }
  });

  it("drops every line of a role: no effort, seats or token cost, and no capability needed", () => {
    const tl: Timeline = { ...template, lines: lines().map((l) => (l.role === "RE" ? { ...l, capability: null } : l)) };
    const base = calculate(input(), config, modelCatalog);
    const reIds = tl.lines.filter((l) => l.role === "RE").map((l) => l.id);
    const r = calculate(input({ timeline: tl, droppedLineIds: reIds }), config, modelCatalog);
    expect(r.ready).toBe(true);
    expect(r.lines.some((l) => l.role === "RE")).toBe(false);
    expect(r.roles.some((x) => x.role === "RE")).toBe(false);
    const reBaseline = base.roles.find((x) => x.role === "RE")!.baselinePD;
    expect(r.totals.droppedPD).toBeCloseTo(reBaseline);
    expect(r.totals.baselinePD).toBeCloseTo(base.totals.baselinePD - reBaseline);
    for (const p of ["enterprise", "team", "individual"] as const) {
      expect(r.costs![p].rows.some((x) => x.role === "RE")).toBe(false);
    }
    // Dropping a line can only shorten the AI plan or leave it as it is.
    expect(r.aiTimeline!.aiWeeks).toBeLessThanOrEqual(base.aiTimeline!.aiWeeks);
    expect(r.costs!.enterprise.estimate!).toBeLessThan(base.costs!.enterprise.estimate!);
  });

  it("is not ready when every line is dropped", () => {
    const r = calculate(input({ droppedLineIds: lines().map((l) => l.id) }), config, modelCatalog);
    expect(r.ready).toBe(false);
    expect(r.missing.join(" ")).toMatch(/Every line is dropped/);
  });
});

describe("staffable FTE (fteRounding)", () => {
  const days = 5;

  it("staffs 0.45 FTE over 13 weeks at 0.5 FTE for 12 weeks", () => {
    expect(staffLine(0.45 * 13 * days, 13, days, config)).toEqual({ fte: 0.5, weeks: 12 });
  });

  it("keeps an exact step as it is", () => {
    expect(staffLine(0.6 * 10 * days, 10, days, config)).toEqual({ fte: 0.6, weeks: 10 });
  });

  it("raises a tiny FTE to the minimum and shortens the line", () => {
    const s = staffLine(0.03 * 10 * days, 10, days, config);
    expect(s.fte).toBe(config.fteRounding!.min);
    expect(s.weeks).toBeLessThan(10);
    expect(s.fte * s.weeks * days).toBeGreaterThanOrEqual(0.03 * 10 * days - 1e-9);
  });

  it("staffs every AI plan line at one FTE in 10% steps, within its window, within a week of the effort", () => {
    const res = calculate(workedExample(), config, modelCatalog);
    for (const a of res.aiTimeline!.lines) {
      expect(Math.round(a.fte * 10) / 10, a.lineId).toBeCloseTo(a.fte, 9);
      expect(a.endWeek).toBeLessThanOrEqual(res.aiTimeline!.aiWeeks);
      expect(a.adjustedPD).toBeGreaterThanOrEqual(a.requiredPD - 1e-9);
      expect(a.adjustedPD - a.requiredPD).toBeLessThan(a.fte * config.aiWeekWorkingDays + 1e-9);
    }
    const staffed = res.lines.reduce((a, l) => a + l.adjustedPD, 0);
    expect(res.totals.adjustedPD).toBeCloseTo(staffed, 9);
  });

  it("keeps a gain override inside the role's range", () => {
    const res = calculate({ ...workedExample(), overrides: { DevOps: 9 } }, config, modelCatalog);
    expect(res.roles.find((r) => r.role === "DevOps")!.appliedGain).toBe(config.gainRanges.DevOps.maxGain);
  });
});

describe("gain override per line", () => {
  it("lets one line of a role have its own gain, and gives the role its lines' weighted gain", () => {
    const ex = workedExample();
    const dev = ex.timeline!.lines.filter((l) => l.role === "Agentic Full Stack Engineer");
    const res = calculate({ ...ex, overrides: { "Agentic Full Stack Engineer": 3 }, lineOverrides: { [dev[0].id]: 2 } }, specCfg, modelCatalog);
    const lines = res.lines.filter((l) => l.role === "Agentic Full Stack Engineer");
    expect(lines[0].appliedGain).toBe(2);
    expect(lines[0].overridden).toBe(true);
    expect(lines[1].appliedGain).toBe(3);
    const role = res.roles.find((r) => r.role === "Agentic Full Stack Engineer")!;
    const bpd = lines.reduce((a, l) => a + l.baselinePD, 0);
    expect(role.appliedGain).toBeCloseTo(bpd / lines.reduce((a, l) => a + l.baselinePD / l.appliedGain, 0), 9);
    expect(role.overridden).toBe(true);
  });
});
