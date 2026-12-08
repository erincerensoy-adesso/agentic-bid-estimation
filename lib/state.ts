import { config } from "./config";
import { enforceLinks, setAnswer } from "./survey";
import type { Billing, PricingPlan } from "./types";
import type { AnswerSource, Capability, Level, LlmSuggestion, QuestionId, Role, SurveyAnswer, Timeline } from "./types";

export interface PrefillStatus {
  state: "idle" | "running" | "done" | "error";
  message?: string;
  /** The context text the last finished run used, to flag later edits. */
  context?: string;
  /** The RFP file names the last finished run used, to flag later changes. */
  files?: string[];
  /** The context document names the last finished run used. */
  contextFiles?: string[];
}

/** Longest bid context accepted, in characters. */
export const CONTEXT_MAX = 20_000;

export interface BidState {
  bidName: string;
  clientName: string;
  rfpFileNames: string[];
  /** Documents added to the context (PDF, DOCX, PPTX, XLSX); the files stay in memory, like the RFP. */
  contextFileNames: string[];
  /** Free-text bid context from the team (client background, constraints, call notes). Sent to the pre-fill with the RFP. */
  context: string;
  prefill: PrefillStatus;
  timeline: Timeline | null;
  allowedModelIds: string[];
  allowedHarnessIds: string[];
  answers: Partial<Record<QuestionId, SurveyAnswer>>;
  overrides: Partial<Record<Role, number>>;
  /** Manual gain per resource line (by line id); wins over the role's override. */
  lineOverrides: Record<string, number>;
  /** Claude plan shown in the headline cost and the role table. */
  pricingPlan: PricingPlan;
  /** Lines left out of the agentic process, by line id (set in Staffing & Skills). */
  droppedLineIds: string[];
  /** Annual or monthly prices for Team and Individual, for every role. */
  billing: Billing;
}

export const initialState: BidState = {
  bidName: "",
  clientName: "",
  rfpFileNames: [],
  contextFileNames: [],
  context: "",
  prefill: { state: "idle" },
  timeline: null,
  allowedModelIds: [],
  allowedHarnessIds: [],
  answers: {},
  overrides: {},
  lineOverrides: {},
  pricingPlan: "enterprise",
  droppedLineIds: [],
  billing: config.pricing.defaultBilling,
};

export type Action =
  | { type: "reset" }
  | { type: "load"; state: BidState }
  | { type: "setMeta"; bidName?: string; clientName?: string }
  | { type: "setRfpFiles"; names: string[] }
  | { type: "setContextFiles"; names: string[] }
  | { type: "setContext"; context: string }
  | { type: "setPrefill"; status: PrefillStatus }
  | { type: "applySuggestions"; suggestions: Record<string, LlmSuggestion | "not_found"> }
  | { type: "setTimeline"; timeline: Timeline | null }
  | { type: "setLineRole"; lineId: string; role: Role | null }
  | { type: "setLineCapability"; lineId: string; capability: Capability | null }
  | { type: "setAllCapabilities"; capability: Capability }
  | { type: "toggleModel"; id: string; on: boolean }
  | { type: "setModels"; ids: string[] }
  | { type: "toggleHarness"; id: string; on: boolean }
  | { type: "setAnswer"; q: QuestionId; level: Level | null }
  | { type: "setOverride"; role: Role; gain: number | null }
  | { type: "setLineOverride"; lineId: string; gain: number | null }
  | { type: "setPricingPlan"; plan: PricingPlan }
  | { type: "setLineDropped"; lineId: string; dropped: boolean }
  /** Drops or restores every line of a role at once (Role mix). */
  | { type: "setRoleDropped"; role: Role; dropped: boolean }
  | { type: "setBilling"; billing: Billing };

function sourceFor(level: Level | null, suggestion?: LlmSuggestion): AnswerSource {
  if (!suggestion) return "operator";
  return level === suggestion.level ? "llm" : "llm-overridden";
}

function toggle(list: string[], id: string, on: boolean): string[] {
  const without = list.filter((x) => x !== id);
  return on ? [...without, id] : without;
}

/** Role names used before the roles were renamed, and what they are called now. */
const RENAMED_ROLES: Record<string, Role> = { Architect: "Agentic SDLC Architect", Dev: "Agentic Full Stack Engineer" };
const renamedRole = <T extends string | null>(r: T): T => ((r && RENAMED_ROLES[r]) ?? r) as T;

/** A bid saved before the role renames: its lines, overrides and dropped roles use the new names. */
function renameRoles(st: BidState): BidState {
  const legacy = (st as { droppedRoles?: string[] }).droppedRoles;
  return {
    ...st,
    timeline: st.timeline && { ...st.timeline, lines: st.timeline.lines.map((l) => ({ ...l, role: renamedRole(l.role) })) },
    overrides: Object.fromEntries(Object.entries(st.overrides ?? {}).map(([r, g]) => [renamedRole(r), g])),
    ...(legacy ? { droppedRoles: legacy.map((r) => renamedRole(r)) } : {}),
  } as BidState;
}

export function reducer(s: BidState, a: Action): BidState {
  switch (a.type) {
    case "reset":
      return initialState;
    case "load": {
      const loaded = renameRoles({ ...initialState, ...a.state, prefill: { state: "idle" as const } });
      // Bids saved before lines could be dropped one by one hold dropped roles: drop those roles' lines instead.
      const legacy = (loaded as { droppedRoles?: Role[] }).droppedRoles;
      if (!a.state.droppedLineIds && legacy?.length && loaded.timeline) {
        loaded.droppedLineIds = loaded.timeline.lines.filter((l) => l.role && legacy.includes(l.role)).map((l) => l.id);
      }
      delete (loaded as { droppedRoles?: Role[] }).droppedRoles;
      return { ...loaded, answers: enforceLinks(loaded.answers, config) };
    }
    case "setMeta":
      return { ...s, bidName: a.bidName ?? s.bidName, clientName: a.clientName ?? s.clientName };
    case "setRfpFiles":
      return { ...s, rfpFileNames: a.names };
    case "setContextFiles":
      return { ...s, contextFileNames: a.names };
    case "setContext":
      return { ...s, context: a.context.slice(0, CONTEXT_MAX) };
    case "setPrefill":
      return { ...s, prefill: a.status };
    case "applySuggestions": {
      const answers = { ...s.answers };
      for (const [q, sug] of Object.entries(a.suggestions)) {
        const id = q as QuestionId;
        const prev = answers[id];
        const operatorTouched = prev && prev.level != null && prev.source !== "llm";
        if (sug === "not_found") {
          // The question stays empty for the operator unless they already answered it.
          answers[id] = operatorTouched
            ? { level: prev!.level, source: "operator", notFound: true }
            : { level: null, source: "operator", notFound: true };
        } else if (operatorTouched) {
          answers[id] = { level: prev!.level, source: sourceFor(prev!.level, sug), suggestion: sug };
        } else {
          answers[id] = { level: sug.level, source: "llm", suggestion: sug };
        }
      }
      return { ...s, answers: enforceLinks(answers, config) };
    }
    case "setTimeline":
      return { ...s, timeline: a.timeline, overrides: {}, lineOverrides: {}, droppedLineIds: [] };
    case "setLineRole":
    case "setLineCapability":
      if (!s.timeline) return s;
      return {
        ...s,
        timeline: {
          ...s.timeline,
          lines: s.timeline.lines.map((l) =>
            l.id !== a.lineId ? l : a.type === "setLineRole" ? { ...l, role: a.role } : { ...l, capability: a.capability },
          ),
        },
      };
    case "setAllCapabilities":
      if (!s.timeline) return s;
      return { ...s, timeline: { ...s.timeline, lines: s.timeline.lines.map((l) => ({ ...l, capability: a.capability })) } };
    case "toggleModel":
      return { ...s, allowedModelIds: toggle(s.allowedModelIds, a.id, a.on) };
    case "setModels":
      return { ...s, allowedModelIds: a.ids };
    case "toggleHarness":
      return { ...s, allowedHarnessIds: toggle(s.allowedHarnessIds, a.id, a.on) };
    case "setAnswer":
      return { ...s, answers: setAnswer(s.answers, a.q, a.level, config) };
    case "setPricingPlan":
      return { ...s, pricingPlan: a.plan };
    case "setBilling":
      return { ...s, billing: a.billing };
    case "setLineDropped":
    case "setRoleDropped": {
      const ids =
        a.type === "setLineDropped" ? [a.lineId] : (s.timeline?.lines ?? []).filter((l) => l.role === a.role).map((l) => l.id);
      const droppedLineIds = a.dropped
        ? [...new Set([...s.droppedLineIds, ...ids])]
        : s.droppedLineIds.filter((id) => !ids.includes(id));
      // A role with no line left in the agentic process keeps no gain override.
      const overrides = { ...s.overrides };
      for (const role of Object.keys(overrides) as Role[]) {
        const roleLines = (s.timeline?.lines ?? []).filter((l) => l.role === role);
        if (roleLines.length && roleLines.every((l) => droppedLineIds.includes(l.id))) delete overrides[role];
      }
      return { ...s, droppedLineIds, overrides };
    }
    case "setOverride": {
      const overrides = { ...s.overrides };
      if (a.gain == null) delete overrides[a.role];
      else overrides[a.role] = a.gain;
      // The role slider sets every line of the role: its lines' own overrides go.
      const roleLineIds = new Set((s.timeline?.lines ?? []).filter((l) => l.role === a.role).map((l) => l.id));
      const lineOverrides = Object.fromEntries(Object.entries(s.lineOverrides ?? {}).filter(([id]) => !roleLineIds.has(id)));
      return { ...s, overrides, lineOverrides };
    }
    case "setLineOverride": {
      const lineOverrides = { ...(s.lineOverrides ?? {}) };
      if (a.gain == null) delete lineOverrides[a.lineId];
      else lineOverrides[a.lineId] = a.gain;
      return { ...s, lineOverrides };
    }
  }
}

export const STORAGE_KEY = "bid-estimation:v1";
