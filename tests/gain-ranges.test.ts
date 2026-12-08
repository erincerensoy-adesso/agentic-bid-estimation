import { describe, expect, it } from "vitest";
import { calculate, complexityScore, gainPotential, lineGain } from "../lib/calc";
import { config, modelCatalog } from "../lib/config";
import type { CalcInput, QuestionId, Role, Timeline } from "../lib/types";

describe("per-role gain ranges (config)", () => {
  it("every role has a valid range inside the slider scale", () => {
    for (const role of config.roles) {
      const r = config.gainRanges[role];
      expect(r, role).toBeDefined();
      expect(r.floor).toBeLessThanOrEqual(r.minPotential);
      expect(r.minPotential).toBeLessThanOrEqual(r.maxGain);
      expect(r.floor).toBeGreaterThanOrEqual(config.slider.min);
      expect(r.maxGain).toBeLessThanOrEqual(config.slider.max);
    }
  });

  it("divides every computed gain by 1 + aiOverhead, never below 1x", () => {
    const noOverhead = { ...config, aiOverhead: { share: 0 } };
    for (const role of config.roles) {
      const p = gainPotential(0.3, role, config);
      expect(lineGain(p, 1, role, config)).toBeCloseTo(Math.max(1, lineGain(p, 1, role, noOverhead) / (1 + config.aiOverhead!.share)), 12);
    }
  });

  it("uses a 1.2x minimum gain (floor) for every role", () => {
    for (const role of config.roles) expect(config.gainRanges[role].floor).toBe(1.2);
  });

  it("hits each role's maxGain at complexity 0, minPotential at 1, and floor without enablement", () => {
    for (const role of config.roles) {
      const r = config.gainRanges[role];
      expect(gainPotential(0, role, config)).toBeCloseTo(r.maxGain, 12);
      expect(gainPotential(1, role, config)).toBeCloseTo(r.minPotential, 12);
      // Without enablement a line gets the floor, net of the AI overhead, never below 1x.
      expect(lineGain(gainPotential(0.5, role, config), 0, role, config)).toBeCloseTo(Math.max(1, r.floor / (1 + config.aiOverhead!.share)), 12);
    }
  });

  it("keeps people-facing roles low and Dev highest for a typical bid", () => {
    // Complexity scores from an operator's bid (NBF Mobile App), full enablement.
    const C: Record<Role, number> = {
      "Delivery Manager": 0.646, RE: 0.667, QA: 0.615, "UX-UI": 0.778, "Agentic SDLC Architect": 0.6, "Agentic Full Stack Engineer": 0.605, DevOps: 0.583,
    };
    const g = Object.fromEntries(config.roles.map((r) => [r, gainPotential(C[r], r, config)])) as Record<Role, number>;
    expect(g["Delivery Manager"]).toBeGreaterThanOrEqual(1.2);
    expect(g["Delivery Manager"]).toBeLessThanOrEqual(1.5);
    expect(g.RE).toBeGreaterThan(g["Delivery Manager"]);
    expect(g.RE).toBeLessThan(2.5);
    for (const r of config.roles) if (r !== "Agentic Full Stack Engineer") expect(g["Agentic Full Stack Engineer"]).toBeGreaterThan(g[r]);
  });

  it("holds every role at its own floor when no capable model is allowed", () => {
    const timeline: Timeline = {
      fileName: "t.xlsx",
      workingDays: [5, 5],
      warnings: [],
      lines: config.roles.map((role, i) => ({ id: `l${i}`, row: i + 4, techDomain: "", name: "", title: role, role, capability: "AI Native", fte: [1, 1] })),
    };
    const answers: CalcInput["answers"] = {};
    config.survey.forEach((q) => (answers[q.id as QuestionId] = { level: 1, source: "operator" }));
    const res = calculate({ timeline, allowedModelIds: ["gpt-5.2"], allowedHarnessIds: ["aifactory-claude-code"], answers, overrides: {} }, config, modelCatalog);
    expect(res.ready).toBe(true);
    for (const r of res.roles) if (!r.followsProject) expect(r.appliedGain).toBeCloseTo(Math.max(1, config.gainRanges[r.role].floor / (1 + config.aiOverhead!.share)), 12);
    // The Delivery Manager follows the project length: staffed as in the baseline for the whole (unchanged) plan.
    expect(res.roles.find((r) => r.role === "Delivery Manager")!.followsProject).toBe(true);
    // Every answer at Moderate scores halfway (levelScores in config/survey.json).
    expect(complexityScore("Agentic Full Stack Engineer", answers, config)).toBeCloseTo(0.5, 12);
  });
});
