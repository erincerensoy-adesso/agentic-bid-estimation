import { describe, expect, it } from "vitest";
import { initialState, reducer, type BidState } from "../lib/state";
import type { ResourceLine, Timeline } from "../lib/types";

const line = (id: string, role: ResourceLine["role"]): ResourceLine =>
  ({ id, row: 1, techDomain: "", name: "", title: `${role} ${id}`, role, capability: "AI Native", fte: [1] }) as ResourceLine;
const timeline: Timeline = { fileName: "t.xlsx", workingDays: [5], warnings: [], lines: [line("a", "Agentic Full Stack Engineer"), line("b", "Agentic Full Stack Engineer"), line("c", "QA")] };
const start: BidState = { ...initialState, timeline, overrides: { "Agentic Full Stack Engineer": 3 } };

describe("dropping lines", () => {
  it("drops one line and keeps the other lines of its role, and the role's override", () => {
    const s = reducer(start, { type: "setLineDropped", lineId: "a", dropped: true });
    expect(s.droppedLineIds).toEqual(["a"]);
    expect(s.overrides).toEqual({ "Agentic Full Stack Engineer": 3 });
    expect(reducer(s, { type: "setLineDropped", lineId: "a", dropped: false }).droppedLineIds).toEqual([]);
  });

  it("drops every line of a role from the Role mix, and its override with it", () => {
    const s = reducer(start, { type: "setRoleDropped", role: "Agentic Full Stack Engineer", dropped: true });
    expect(s.droppedLineIds).toEqual(["a", "b"]);
    expect(s.overrides).toEqual({});
    expect(reducer(s, { type: "setRoleDropped", role: "Agentic Full Stack Engineer", dropped: false }).droppedLineIds).toEqual([]);
  });

  it("turns a bid saved with dropped roles into its dropped lines", () => {
    const old = { ...start, droppedRoles: ["QA"] } as unknown as BidState;
    delete (old as Partial<BidState>).droppedLineIds;
    const s = reducer(initialState, { type: "load", state: old });
    expect(s.droppedLineIds).toEqual(["c"]);
    expect("droppedRoles" in s).toBe(false);
  });

  it("renames Architect and Dev in a bid saved before the roles were renamed", () => {
    const old = {
      ...initialState,
      timeline: { ...timeline, lines: [{ ...timeline.lines[0], role: "Dev" }, { ...timeline.lines[2], role: "Architect" }] },
      overrides: { Dev: 4 },
      droppedRoles: ["Architect"],
    } as unknown as BidState;
    delete (old as Partial<BidState>).droppedLineIds;
    const s = reducer(initialState, { type: "load", state: old });
    expect(s.timeline!.lines.map((l) => l.role)).toEqual(["Agentic Full Stack Engineer", "Agentic SDLC Architect"]);
    expect(s.overrides).toEqual({ "Agentic Full Stack Engineer": 4 });
    expect(s.droppedLineIds).toEqual(["c"]);
  });
});

describe("gain overrides per line", () => {
  it("sets one line's gain, and the role slider replaces the role's line overrides", () => {
    let s = reducer(start, { type: "setLineOverride", lineId: "a", gain: 2 });
    expect(s.lineOverrides).toEqual({ a: 2 });
    s = reducer(s, { type: "setLineOverride", lineId: "c", gain: 3 });
    s = reducer(s, { type: "setOverride", role: "Agentic Full Stack Engineer", gain: 4 });
    expect(s.lineOverrides).toEqual({ c: 3 });
    expect(reducer(s, { type: "setLineOverride", lineId: "c", gain: null }).lineOverrides).toEqual({});
  });
});
