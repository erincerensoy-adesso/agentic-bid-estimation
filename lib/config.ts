/**
 * Calculation parameters, split by topic (see config/README.md):
 * staffing.json, survey.json, role-gains.json, model-harness-gains.json, token-costs.json, plus the model catalog and the plan comparison.
 * They are merged into one EstimationConfig; a key may live in only one file.
 */
import aiSetup from "../config/model-harness-gains.json";
import gains from "../config/role-gains.json";
import rawPlanComparison from "../config/claude-plan-comparison.json";
import rawCatalog from "../config/model-catalog.json";
import staffing from "../config/staffing.json";
import survey from "../config/survey.json";
import tokenCosts from "../config/token-costs.json";
import type { EstimationConfig, ModelEntry, PlanComparison } from "./types";

export const CONFIG_FILES = { "staffing.json": staffing, "survey.json": survey, "role-gains.json": gains, "model-harness-gains.json": aiSetup, "token-costs.json": tokenCosts };

function merge(files: Record<string, Record<string, unknown>>): EstimationConfig {
  const out: Record<string, unknown> = {};
  const from: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    for (const [key, value] of Object.entries(content)) {
      if (key === "_comment") continue;
      if (key in out) throw new Error(`Config key "${key}" is in both config/${from[key]} and config/${file}.`);
      out[key] = value;
      from[key] = file;
    }
  }
  return out as unknown as EstimationConfig;
}

export const config = merge(CONFIG_FILES);
export const modelCatalog = (rawCatalog as unknown as { models: ModelEntry[] }).models;
/** Shown to the customer next to the plan costs; not a calculation parameter, so it is not merged. */
export const planComparison = rawPlanComparison as unknown as PlanComparison;
