/**
 * Calculation parameters, split by topic (see config/README.md):
 * staffing.json, survey.json, gains.json, ai-setup.json, costs.json, plus the model catalog.
 * They are merged into one EstimationConfig; a key may live in only one file.
 */
import aiSetup from "../config/ai-setup.json";
import costs from "../config/costs.json";
import gains from "../config/gains.json";
import rawCatalog from "../config/model-catalog.json";
import staffing from "../config/staffing.json";
import survey from "../config/survey.json";
import type { EstimationConfig, ModelEntry } from "./types";

export const CONFIG_FILES = { "staffing.json": staffing, "survey.json": survey, "gains.json": gains, "ai-setup.json": aiSetup, "costs.json": costs };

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
