import { describe, expect, it } from "vitest";
import { CONFIG_FILES, config } from "../lib/config";

describe("config files", () => {
  it("merge into one configuration with every parameter the calculation uses", () => {
    for (const key of [
      "roles", "roleMapping", "followsProject", "pdPerMonth", "aiWeekWorkingDays", "defaultWorkingDaysPerWeek",
      "survey", "surveyGroups", "surveyScaleLabels", "levelScores", "surveyLinks", "weights",
      "gainRanges", "personFactors", "slider", "modelTierFactors", "harnesses", "tokenRates", "capabilityTokenMultiplier", "tokenCostMargin", "pricing",
    ]) expect(config, key).toHaveProperty(key);
  });

  it("keeps each key in exactly one file", () => {
    const seen = new Map<string, string>();
    for (const [file, content] of Object.entries(CONFIG_FILES)) {
      for (const key of Object.keys(content)) {
        if (key === "_comment") continue;
        expect(seen.get(key), `${key} in ${file}`).toBeUndefined();
        seen.set(key, file);
      }
    }
  });

  it("has a gain range, token rate and weight for every role", () => {
    for (const role of config.roles) {
      expect(config.gainRanges[role]).toBeDefined();
      expect(config.tokenRates[role].min, role).toBeLessThan(config.tokenRates[role].max);
      expect(config.pricing.individual.plans[config.pricing.individual.planByRole[role]], role).toBeDefined();
      for (const q of config.survey) expect(config.weights[q.id][role]).toBeTypeOf("number");
    }
  });
});

describe("plan comparison", () => {
  it("has pros, cons and a value for every plan in every row", async () => {
    const { planComparison } = await import("../lib/config");
    const { PLANS } = await import("../lib/pricing");
    for (const p of PLANS) {
      expect(planComparison.plans[p].pros.length, p).toBeGreaterThan(0);
      expect(planComparison.plans[p].cons.length, p).toBeGreaterThan(0);
    }
    for (const s of planComparison.sections) for (const r of s.rows) for (const p of PLANS) {
      expect(["yes", "no", "partial", "info"], `${r.label} / ${p}`).toContain(r[p].mark);
      expect(r[p].text, `${r.label} / ${p}`).not.toBe("");
    }
  });
});
