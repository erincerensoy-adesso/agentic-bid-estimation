import { describe, expect, it } from "vitest";
import { CONFIG_FILES, config } from "../lib/config";

describe("config files", () => {
  it("merge into one configuration with every parameter the calculation uses", () => {
    for (const key of [
      "roles", "roleMapping", "followsProject", "pdPerMonth", "aiWeekWorkingDays", "defaultWorkingDaysPerWeek",
      "survey", "surveyGroups", "surveyScaleLabels", "surveyLinks", "weights",
      "gainRanges", "personFactors", "slider", "modelTierFactors", "harnesses", "tokenRates", "pricing",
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
      expect(config.tokenRates[role]).toBeDefined();
      for (const q of config.survey) expect(config.weights[q.id][role]).toBeTypeOf("number");
    }
  });
});
