/**
 * Pure, side-effect-free estimation engine (spec section 6).
 * No rounding is applied to intermediate values; rounding is a display concern.
 */
import { computePlanCosts, type PlanCost } from "./pricing";
import { contradictions } from "./survey";
import type {
  CalcInput,
  Capability,
  EstimationConfig,
  HarnessEntry,
  Level,
  ModelEntry,
  QuestionId,
  ResourceLine,
  Role,
  Timeline,
} from "./types";

export interface ModelInEffect {
  model: ModelEntry | null;
  tierLabel: keyof EstimationConfig["modelTierFactors"] | null;
  M: number;
}

export interface LineResult {
  line: ResourceLine;
  role: Role;
  capability: Capability;
  baselinePD: number;
  activeWeeks: number;
  /** Average FTE over active weeks. */
  avgBaselineFte: number;
  /** First active week (0-based) and the week after the last active week. */
  start: number;
  end: number;
  E: number;
  /**
   * Level of effort: runs as long as the project, does not set the AI duration, and keeps its baseline staffing
   * for the shorter AI plan. Its gains are the effective gain (baseline PD / AI PD), not from the survey.
   */
  followsProject: boolean;
  /** Gain from complexity and enablement, before the line follows the project length. */
  modelGain: number;
  computedGain: number;
  appliedGain: number;
  /** The line has its own gain override. */
  overridden: boolean;
  /** AI PD: the staffed effort (after FTE rounding). */
  adjustedPD: number;
  /** AI PD the gain requires, before the FTE is rounded to a staffable figure. */
  requiredPD: number;
}

/**
 * Whether a line follows the project length, by the config rule (followsProject in staffing.json). A per-line choice
 * saved by an earlier version is ignored: the operator can no longer see or change it.
 */
export function followsProject(line: Pick<ResourceLine, "role" | "title">, cfg: EstimationConfig): boolean {
  const rule = cfg.followsProject;
  if (!rule) return false;
  if (line.role && rule.roles.includes(line.role)) return true;
  const title = line.title.toLowerCase();
  return rule.titleContains.some((w) => title.includes(w.toLowerCase()));
}

export interface RoleResult {
  role: Role;
  baselinePD: number;
  complexity: number;
  potential: number;
  computedGain: number;
  appliedGain: number;
  overridden: boolean;
  /** Every line of the role follows the project length, so its gain cannot be overridden. */
  followsProject: boolean;
  adjustedPD: number;
  pdSaved: number;
  /** AI-adjusted effort in FTE-months (AI PD ÷ PD per month); shown in the report, not used for cost. */
  fteMonths: number;
}

export interface AiTimelineLine {
  lineId: string;
  startWeek: number; // 0-based, inclusive
  endWeek: number; // 0-based, exclusive
  weeks: number;
  fte: number;
  adjustedPD: number;
  /** AI PD before the FTE was rounded. */
  requiredPD: number;
}


export interface AiTimeline {
  baselineWeeks: number;
  /** The slowest delivery line and its gain (it sets the duration only under the slowestLine rule). */
  slowestGain: number;
  slowestLineId: string | null;
  /** The rule that set the duration, and the gain it compressed the plan by. */
  durationRule: "effortWeighted" | "slowestLine";
  /** The effort gain the rule picked (weighted or slowest), before the calendar elasticity. */
  effortGain: number;
  /** The calendar compression: effortGain ^ calendarElasticity. */
  durationGain: number;
  aiWeeks: number;
  lines: AiTimelineLine[];
}

export interface Totals {
  baselinePD: number;
  adjustedPD: number;
  pdSaved: number;
  overallGain: number;
  fteMonths: number;
  /** Baseline PD of the lines dropped from the agentic process (not in baselinePD or the AI plan). */
  droppedPD: number;
  /** Headline figures against the whole baseline: dropped lines count as effort the AI plan no longer needs. */
  fullBaselinePD: number;
  fullPdSaved: number;
  fullGain: number;
}

export interface CalcResult {
  ready: boolean;
  missing: string[];
  warnings: string[];
  blockingWarning: string | null;
  modelInEffect: ModelInEffect;
  harnessInEffect: HarnessEntry | null;
  H: number;
  lines: LineResult[];
  roles: RoleResult[];
  totals: Totals;
  aiTimeline: AiTimeline | null;
  /** AI cost under each Claude plan; null until results are available. */
  costs: Record<import("./types").PricingPlan, PlanCost> | null;
}

export const NO_MODEL_WARNING =
  "No allowed model reaches the AI Assisted tier. Gains are held at the minimum gain for each role.";

const EPS = 1e-9;

export function baselinePD(fte: number[], workingDays: number[]): number {
  let sum = 0;
  for (let i = 0; i < fte.length; i++) sum += (fte[i] || 0) * (workingDays[i] ?? 0);
  return sum;
}

export function activeRange(fte: number[]): { start: number; end: number; activeWeeks: number } {
  let start = -1;
  let end = -1;
  let activeWeeks = 0;
  fte.forEach((v, i) => {
    if (v !== 0) {
      activeWeeks++;
      if (start < 0) start = i;
      end = i + 1;
    }
  });
  return { start, end, activeWeeks };
}

/** C(role) = Σ w·score(level) / Σ w, range 0..1, with the scores from levelScores. Unanswered questions count as 0 (results are gated on completeness anyway). */
export function complexityScore(role: Role, answers: CalcInput["answers"], cfg: EstimationConfig): number {
  let num = 0;
  let den = 0;
  for (const q of cfg.survey) {
    const w = cfg.weights[q.id]?.[role] ?? 0;
    const level = answers[q.id as QuestionId]?.level;
    num += w * (level == null ? 0 : cfg.levelScores.scores[level]);
    den += w;
  }
  return den === 0 ? 0 : num / den;
}

export interface QuestionRoleEffect {
  role: Role;
  /** This question's weight for the role (0 = no effect). */
  weight: number;
  /** Share of the role's total weight, 0..1. */
  share: number;
  /** Gain potential for each of the four answers, with the other answers as they are. */
  gains: [number, number, number, number];
}

/** What each answer to one question would do to each role's gain potential, holding the other answers. */
export function questionEffect(qid: QuestionId, answers: CalcInput["answers"], cfg: EstimationConfig): QuestionRoleEffect[] {
  return cfg.roles.map((role) => {
    const weight = cfg.weights[qid]?.[role] ?? 0;
    const total = cfg.survey.reduce((a, q) => a + (cfg.weights[q.id]?.[role] ?? 0), 0);
    const gains = ([0, 1, 2, 3] as Level[]).map((level) =>
      gainPotential(complexityScore(role, { ...answers, [qid]: { level, source: "operator" } }, cfg), role, cfg),
    ) as QuestionRoleEffect["gains"];
    return { role, weight, share: total ? weight / total : 0, gains };
  });
}

/** Geometric interpolation from the role's maxGain (complexity 0) to its minPotential (complexity 1). */
export function gainPotential(c: number, role: Role, cfg: EstimationConfig): number {
  const r = cfg.gainRanges[role];
  return r.maxGain * Math.pow(r.minPotential / r.maxGain, c);
}

export function modelInEffect(allowedIds: string[], catalog: ModelEntry[], cfg: EstimationConfig): ModelInEffect {
  let best: ModelInEffect = { model: null, tierLabel: null, M: 0 };
  let bestScore = -1;
  for (const id of allowedIds) {
    const m = catalog.find((x) => x.id === id);
    if (!m) continue;
    const tierLabel: ModelInEffect["tierLabel"] =
      m.tier === "AI Native" && m.borderline ? "AI Native (borderline)" : m.tier;
    const M = cfg.modelTierFactors[tierLabel!] ?? 0;
    if (M > bestScore) {
      bestScore = M;
      best = { model: m, tierLabel, M };
    }
  }
  return best;
}

export function harnessInEffect(allowedIds: string[], cfg: EstimationConfig): HarnessEntry | null {
  let best: HarnessEntry | null = null;
  for (const id of allowedIds) {
    const h = cfg.harnesses.find((x) => x.id === id);
    if (h && (!best || h.factor > best.factor)) best = h;
  }
  return best;
}

/** A line's gain: from the floor towards the potential by E, net of the AI overhead (aiOverhead), never below 1x. */
/** A gain override stays inside the role's slider: from the slider minimum to the role's maxGain. */
export function clampOverride(g: number | undefined, role: Role, cfg: EstimationConfig): number | undefined {
  if (g == null) return undefined;
  return Math.min(cfg.gainRanges[role].maxGain, Math.max(cfg.slider.min, g));
}

/**
 * Staffs a line at one FTE in steps (fteRounding): the needed FTE rounded up to the step, at least the minimum; the line
 * then works only as many weeks as its effort needs at that FTE, from its first week, so its bar ends earlier instead of
 * the effort growing. The effort stays within one week at that FTE of what the gain requires.
 */
export function staffLine(requiredPD: number, weeks: number, days: number, cfg: EstimationConfig): { fte: number; weeks: number } {
  const step = cfg.fteRounding?.step ?? 0;
  const min = cfg.fteRounding?.min ?? 0;
  if (weeks <= 0 || requiredPD <= EPS) return { fte: 0, weeks };
  const raw = requiredPD / (weeks * days);
  const stepped = step > 0 ? Math.round(Math.ceil(raw / step - 1e-6) * step * 1e6) / 1e6 : raw;
  const fte = Math.max(min, stepped);
  const need = Math.min(weeks, Math.max(1, Math.ceil(requiredPD / (fte * days) - 1e-6)));
  return { fte, weeks: need };
}

export function lineGain(potential: number, E: number, role: Role, cfg: EstimationConfig): number {
  const floor = cfg.gainRanges[role].floor;
  const gross = floor + (potential - floor) * E;
  return Math.max(1, gross / (1 + (cfg.aiOverhead?.share ?? 0)));
}

/** Checks the preconditions in spec section 4. */
export function missingInputs(input: CalcInput, cfg: EstimationConfig): string[] {
  const missing: string[] = [];
  const t = input.timeline;
  if (!t || t.lines.length === 0) missing.push("Upload and parse the baseline timeline.");
  else {
    const dropped = input.droppedLineIds ?? [];
    const kept = t.lines.filter((l) => !dropped.includes(l.id));
    const noRole = kept.filter((l) => !l.role).length;
    const noCap = kept.filter((l) => !l.capability).length;
    if (noRole) missing.push(`${noRole} resource line(s) have no role.`);
    if (noCap) missing.push(`${noCap} resource line(s) have no person capability.`);
    if (kept.length === 0) {
      missing.push("Every line is dropped from the agentic process; keep at least one.");
    } else if (!kept.some((l) => l.fte.some((f) => f > 0))) {
      missing.push("No kept resource line has any FTE; keep a line that is staffed.");
    }
  }
  if (input.allowedModelIds.length === 0) missing.push("Select at least one allowed model.");
  if (input.allowedHarnessIds.length === 0) missing.push("Select at least one allowed harness.");
  const unanswered = cfg.survey.filter((q) => input.answers[q.id as QuestionId]?.level == null).length;
  if (unanswered) missing.push(`${unanswered} survey question(s) are unanswered.`);
  missing.push(...contradictions(input.answers, cfg));
  return missing;
}

function emptyTotals(): Totals {
  return { baselinePD: 0, adjustedPD: 0, pdSaved: 0, overallGain: 0, fteMonths: 0, droppedPD: 0, fullBaselinePD: 0, fullPdSaved: 0, fullGain: 0 };
}

export function calculate(input: CalcInput, cfg: EstimationConfig, catalog: ModelEntry[]): CalcResult {
  const missing = missingInputs(input, cfg);
  const mie = modelInEffect(input.allowedModelIds, catalog, cfg);
  const hie = harnessInEffect(input.allowedHarnessIds, cfg);
  const H = hie?.factor ?? 0;
  const warnings: string[] = [...(input.timeline?.warnings ?? [])];
  const blockingWarning = input.allowedModelIds.length > 0 && mie.M === 0 ? NO_MODEL_WARNING : null;

  const base: CalcResult = {
    ready: missing.length === 0,
    missing,
    warnings,
    blockingWarning,
    modelInEffect: mie,
    harnessInEffect: hie,
    H,
    lines: [],
    roles: [],
    totals: emptyTotals(),
    aiTimeline: null,
    costs: null,
  };
  if (!base.ready) return base;

  const timeline = input.timeline as Timeline;

  const complexity = {} as Record<Role, number>;
  const potential = {} as Record<Role, number>;
  for (const role of cfg.roles) {
    complexity[role] = complexityScore(role, input.answers, cfg);
    potential[role] = gainPotential(complexity[role], role, cfg);
  }

  const dropped = input.droppedLineIds ?? [];
  const lines: LineResult[] = timeline.lines.filter((line) => !dropped.includes(line.id)).map((line) => {
    const role = line.role as Role;
    const capability = line.capability as Capability;
    const pd = baselinePD(line.fte, timeline.workingDays);
    const { start, end, activeWeeks } = activeRange(line.fte);
    const fteSum = line.fte.reduce((a, b) => a + (b || 0), 0);
    const E = mie.M * H * cfg.personFactors[capability];
    const computedGain = lineGain(potential[role], E, role, cfg);
    const follows = followsProject(line, cfg);
    const lineOverride = follows ? undefined : clampOverride(input.lineOverrides?.[line.id], role, cfg);
    const override = follows ? undefined : lineOverride ?? clampOverride(input.overrides[role], role, cfg);
    const appliedGain = override ?? computedGain;
    return {
      overridden: lineOverride != null,
      line,
      role,
      capability,
      baselinePD: pd,
      activeWeeks,
      avgBaselineFte: activeWeeks ? fteSum / activeWeeks : 0,
      start,
      end,
      E,
      followsProject: follows,
      modelGain: computedGain,
      computedGain,
      appliedGain,
      adjustedPD: pd / appliedGain,
      requiredPD: pd / appliedGain,
    };
  });

  // The AI duration comes from the delivery lines; level-of-effort lines are then staffed as in the baseline
  // for their (shorter) span on the AI plan.
  const aiTimeline = computeAiTimeline(lines, cfg);
  if (aiTimeline) {
    for (const l of lines) {
      if (!l.followsProject || l.activeWeeks === 0) continue;
      const a = aiTimeline.lines.find((x) => x.lineId === l.line.id)!;
      const span = l.end - l.start;
      l.adjustedPD = l.baselinePD * Math.min(1, a.weeks / span);
      const g = l.adjustedPD > EPS ? l.baselinePD / l.adjustedPD : 1;
      l.computedGain = l.appliedGain = g;
      a.adjustedPD = l.adjustedPD;
      a.fte = l.adjustedPD / (a.weeks * cfg.aiWeekWorkingDays);
    }
    // Staffable FTE: one FTE per line in steps; the line works only the weeks it needs at that FTE.
    for (const l of lines) {
      const a = aiTimeline.lines.find((x) => x.lineId === l.line.id);
      if (!a) continue;
      a.requiredPD = l.requiredPD = a.adjustedPD;
      if (!cfg.fteRounding || (cfg.fteRounding.step <= 0 && cfg.fteRounding.min <= 0) || a.weeks <= 0) continue;
      const st = staffLine(a.requiredPD, a.weeks, cfg.aiWeekWorkingDays, cfg);
      a.fte = st.fte;
      a.weeks = st.weeks;
      a.endWeek = a.startWeek + st.weeks;
      a.adjustedPD = l.adjustedPD = st.fte * st.weeks * cfg.aiWeekWorkingDays;
    }
  }

  const roles: RoleResult[] = [];
  for (const role of cfg.roles) {
    const rl = lines.filter((l) => l.role === role);
    if (rl.length === 0) continue;
    const bpd = rl.reduce((a, l) => a + l.baselinePD, 0);
    const computedAdj = rl.reduce((a, l) => a + l.baselinePD / l.computedGain, 0);
    const adj = rl.reduce((a, l) => a + l.adjustedPD, 0);
    const computedGain = computedAdj > EPS ? bpd / computedAdj : lineGain(potential[role], 0, role, cfg);
    const allFollow = rl.every((l) => l.followsProject);
    const override = allFollow ? undefined : clampOverride(input.overrides[role], role, cfg);
    const lineOverridden = rl.some((l) => l.overridden);
    // With line overrides the role's gain is its lines' effort-weighted gain.
    const required = rl.reduce((a, l) => a + l.requiredPD, 0);
    const appliedGain = lineOverridden && required > EPS ? bpd / required : override ?? computedGain;
    const fteMonths = adj / cfg.pdPerMonth;
    roles.push({
      role,
      baselinePD: bpd,
      complexity: complexity[role],
      potential: potential[role],
      computedGain,
      appliedGain,
      overridden: override != null || lineOverridden,
      followsProject: allFollow,
      adjustedPD: adj,
      pdSaved: bpd - adj,
      fteMonths,
    });
  }

  const totals = emptyTotals();
  for (const r of roles) {
    totals.baselinePD += r.baselinePD;
    totals.adjustedPD += r.adjustedPD;
    totals.fteMonths += r.fteMonths;
  }
  totals.pdSaved = totals.baselinePD - totals.adjustedPD;
  totals.overallGain = totals.adjustedPD > EPS ? totals.baselinePD / totals.adjustedPD : 0;

  totals.droppedPD = timeline.lines
    .filter((l) => dropped.includes(l.id))
    .reduce((a, l) => a + baselinePD(l.fte, timeline.workingDays), 0);
  totals.fullBaselinePD = totals.baselinePD + totals.droppedPD;
  totals.fullPdSaved = totals.fullBaselinePD - totals.adjustedPD;
  totals.fullGain = totals.adjustedPD > EPS ? totals.fullBaselinePD / totals.adjustedPD : 0;

  const costs = aiTimeline ? computePlanCosts(lines, roles, aiTimeline, cfg, input.billing) : null;
  return { ...base, lines, roles, totals, aiTimeline, costs };
}

/**
 * Compresses the baseline plan by one gain (config aiDurationRule): the delivery lines' effort-weighted gain
 * (default), or the slowest delivery line's gain (spec 6.7). Each line keeps its place in the plan; a line slower than
 * that gain needs more people in its window. Lines that follow the project length (level of effort) do not set it.
 */
export function computeAiTimeline(lines: LineResult[], cfg: EstimationConfig): AiTimeline | null {
  const active = lines.filter((l) => l.activeWeeks > 0);
  if (active.length === 0) return null;
  const projectStart = Math.min(...active.map((l) => l.start));
  const projectEnd = Math.max(...active.map((l) => l.end));
  const N = projectEnd - projectStart;
  const delivery = active.filter((l) => !l.followsProject);
  const pool = delivery.length ? delivery : active;
  let slowest = pool[0];
  for (const l of pool) if (l.appliedGain < slowest.appliedGain) slowest = l;
  const gMin = slowest.appliedGain;
  const rule = cfg.aiDurationRule?.rule ?? "effortWeighted";
  const poolAdj = pool.reduce((a, l) => a + l.adjustedPD, 0);
  const weighted = poolAdj > EPS ? pool.reduce((a, l) => a + l.baselinePD, 0) / poolAdj : gMin;
  // The calendar shrinks less than the effort (calendarElasticity; 1 = as fast as the effort).
  const k = cfg.aiDurationRule?.calendarElasticity?.value ?? 1;
  const effortGain = rule === "slowestLine" ? gMin : weighted;
  const g = Math.max(1, Math.pow(effortGain, k));
  // Guard against floating-point noise pushing an exact ratio over an integer (e.g. 28 / 3.5).
  const N_ai = Math.max(1, Math.ceil(N / g - EPS));

  const out: AiTimelineLine[] = active.map((l) => {
    const s = l.start - projectStart;
    const e = l.end - projectStart;
    const s_ai = Math.floor((s * N_ai) / N + EPS);
    const e_ai = Math.max(s_ai + 1, Math.ceil((e * N_ai) / N - EPS));
    const weeks = e_ai - s_ai;
    return {
      lineId: l.line.id,
      startWeek: s_ai,
      endWeek: e_ai,
      weeks,
      fte: l.adjustedPD / (weeks * cfg.aiWeekWorkingDays),
      adjustedPD: l.adjustedPD,
      requiredPD: l.adjustedPD,
    };
  });

  return { baselineWeeks: N, slowestGain: gMin, slowestLineId: slowest.line.id, durationRule: rule, effortGain, durationGain: g, aiWeeks: N_ai, lines: out };
}
