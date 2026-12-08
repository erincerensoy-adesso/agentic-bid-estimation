export type Role = "Delivery Manager" | "RE" | "QA" | "UX-UI" | "Agentic SDLC Architect" | "Agentic Full Stack Engineer" | "DevOps";
export type Capability = "AI Native" | "AI Adaptive";
export type ModelTier = "AI Native" | "AI Assisted" | "Not Recommended" | "Unproven";
export type QuestionId = `Q${number}`;
/** Answer level index: 0..3, scored by levelScores in config/survey.json. */
export type Level = 0 | 1 | 2 | 3;
export type AnswerSource = "llm" | "llm-overridden" | "operator";
export type Confidence = "high" | "medium" | "low";

export interface ResourceLine {
  id: string;
  /** Excel row number in the uploaded file, for operator reference. */
  row: number;
  techDomain: string;
  name: string;
  title: string;
  role: Role | null;
  capability: Capability | null;
  /** FTE per baseline week, in column order (W1..Wn). */
  fte: number[];
}

export interface Timeline {
  fileName: string;
  /** Working days per week column (row 2), same length as each line's fte array. */
  workingDays: number[];
  lines: ResourceLine[];
  warnings: string[];
}

export interface LlmSuggestion {
  level: Level;
  confidence: Confidence;
  excerpt: string;
  location: string;
}

export interface SurveyAnswer {
  level: Level | null;
  source: AnswerSource;
  /** Present when the RFP pre-fill suggested an answer. */
  suggestion?: LlmSuggestion;
  /** The RFP pre-fill looked for this question and the RFP does not address it. */
  notFound?: boolean;
}

export interface ModelEntry {
  id: string;
  name: string;
  vendor: string;
  origin: string;
  licence: "Closed" | "Open weights" | "UAE sovereign";
  tier: ModelTier;
  /** Flagged borderline in the study. Only changes M for AI Native models. */
  borderline: boolean;
  /** Benchmark that placed the model in its tier, as stated in the study. */
  benchmark: string | null;
  score: string | null;
  effort: string | null;
  notes: string;
}

export interface HarnessEntry {
  id: string;
  name: string;
  factor: number;
}

export interface SurveyQuestion {
  id: QuestionId;
  question: string;
  levels: [string, string, string, string];
  /** One-line explanation shown under the question. */
  help: string;
}

/** `dependent` must be at `level` exactly when `primary` is (e.g. Q1 "None" and Q2 "No integrations"). */
export interface SurveyLink {
  primary: QuestionId;
  dependent: QuestionId;
  level: Level;
}

export interface RoleMappingRule {
  role: Role;
  contains: string[];
  wholeWords: string[];
}

export interface GainRange {
  /** Minimum gain: only weak models allowed (E = 0). Gains start here and rise with E. */
  floor: number;
  /** Gain on the most complex project (complexity 1) with full enablement. */
  minPotential: number;
  /** Gain on the simplest project (complexity 0) with full enablement. */
  maxGain: number;
}

export type PricingPlan = "enterprise" | "team" | "individual";
export type TeamSeatType = "standard" | "premium";
export type IndividualPlan = "pro" | "max" | "ultra";
export type Billing = "monthly" | "annual";

export interface PricingConfig {
  weeksPerMonth: number;
  /** Starting value of the billing choice; it applies to Team and Individual. */
  defaultBilling: Billing;
  enterprise: { label: string; seatPerMonth: number; minSeats: number; note: string };
  team: {
    label: string;
    minSeats: number;
    maxSeats: number;
    seatTypes: Record<TeamSeatType, { name: string; annualPerMonth: number; monthlyPerMonth: number }>;
    seatTypeByRole: Record<Role, TeamSeatType>;
    note: string;
  };
  individual: {
    label: string;
    plans: Record<IndividualPlan, { name: string; annualPerMonth: number; monthlyPerMonth: number }>;
    planByRole: Record<Role, IndividualPlan>;
    note: string;
  };
}

export interface EstimationConfig {
  roles: Role[];
  /** Per-role gain range; see the comment in config/role-gains.json. */
  gainRanges: Record<Role, GainRange>;
  pdPerMonth: number;
  aiWeekWorkingDays: number;
  defaultWorkingDaysPerWeek: number;
  slider: { min: number; max: number; step: number };
  modelTierFactors: Record<"AI Native" | "AI Native (borderline)" | "AI Assisted" | "Not Recommended" | "Unproven", number>;
  harnesses: HarnessEntry[];
  personFactors: Record<Capability, number>;
  /** Enterprise token cost per seat person-month: a min-max range per role. */
  /** Enterprise token rate per role, USD per seat person-month. */
  tokenRates: Record<Role, number>;
  /** Multiplies the token rate by the person capability of the line (AI Native 1, AI Adaptive 1.25). */
  capabilityTokenMultiplier: Record<Capability, number>;
  /** Safety range shown around the fixed Team and Individual figures. */
  tokenCostMargin: { share: number };
  /** Range around the Enterprise token usage estimate (0.3 = ±30%). */
  enterpriseTokenMargin: { share: number };
  pricing: PricingConfig;
  roleMapping: RoleMappingRule[];
  /** Level-of-effort lines that follow the project length instead of setting it. */
  followsProject: { roles: Role[]; titleContains: string[] };
  /** What sets the AI duration (config/staffing.json). */
  aiDurationRule: { rule: "effortWeighted" | "slowestLine"; calendarElasticity?: { value: number } };
  /** AI plan FTE rounding (config/staffing.json): steps of `step`, at least `min`. */
  fteRounding?: { step: number; min: number };
  /** Extra AI effort for review, rework and coordination (0.3 = +30%); divides computed gains. */
  aiOverhead?: { share: number };
  survey: SurveyQuestion[];
  /** Sections the survey is shown in; every question appears in exactly one. */
  surveyGroups: { name: string; questions: QuestionId[] }[];
  /** Plain-language name for each answer level, simplest first. */
  surveyScaleLabels: [string, string, string, string];
  /** Complexity score of each answer level (0..1), simplest first. */
  levelScores: { scores: [number, number, number, number] };
  surveyLinks: SurveyLink[];
  weights: Record<string, Record<Role, number>>;
}

export interface CalcInput {
  timeline: Timeline | null;
  allowedModelIds: string[];
  allowedHarnessIds: string[];
  answers: Partial<Record<QuestionId, SurveyAnswer>>;
  /** Manual gain per role (slider). Absent = use computed gain. */
  overrides: Partial<Record<Role, number>>;
  /** Manual gain per resource line (by line id); wins over the role's override. */
  lineOverrides?: Record<string, number>;
  /** Lines the operator left out of the agentic process (by line id): no AI effort, seats or tokens. */
  droppedLineIds?: string[];
  /** Annual or monthly prices for Team and Individual (all roles). Absent = pricing.defaultBilling. */
  billing?: Billing;
}

/** Privacy and governance comparison of the Claude plans (config/claude-plan-comparison.json). */
export type ComparisonMark = "yes" | "no" | "partial" | "info";
export interface ComparisonCell { mark: ComparisonMark; text: string }
export type ComparisonRow = { label: string } & Record<PricingPlan, ComparisonCell>;
export interface PlanComparison {
  asOf: string;
  source: string;
  sources: string[];
  disclaimer: string;
  /** buildsOn: the plan whose points this one includes ("Everything in Team, plus"); null for the first plan. */
  plans: Record<PricingPlan, { covers: string; bestFor: string; buildsOn: PricingPlan | null; pros: string[]; cons: string[] }>;
  sections: { title: string; rows: ComparisonRow[] }[];
}
