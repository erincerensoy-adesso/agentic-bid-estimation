/**
 * AI cost under three Claude plans (pure, no I/O):
 * - enterprise: per seat person-month, the seat fee plus the role's token rate × the line's capability multiplier,
 *   reduced by the line's AI saving (the same share as its human effort saving)
 * - team: seat based, Standard or Premium seat per role, at annual or monthly billing (one choice for all roles)
 * - individual: one Pro, Max or Ultra subscription per person, chosen per role (planByRole), at the same billing
 *
 * One cost row per staffing line, in the staffing order, so the cost tables match Staffing & Skills.
 * The AI timeline is cut into billing months of `weeksPerMonth` weeks; in each month a line needs
 * ceil(its highest weekly AI FTE in that month) people. Seat person-months = the sum over months.
 */
import type { AiTimeline, AiTimelineLine, LineResult, RoleResult } from "./calc";
import type { Billing, Capability, EstimationConfig, PricingPlan, Role } from "./types";

/** One staffing line's cost under a plan. */
export interface PlanRoleCost {
  lineId: string;
  /** The line's title in the baseline, to tell lines of the same role apart. */
  title: string;
  role: Role;
  /** Most people the line needs in any billing month. */
  people: number;
  /** Seat person-months: people needed per billing month, summed. */
  seatMonths: number;
  /** People needed in each billing month of the AI timeline. */
  monthlyPeople: number[];
  /** Looked-up price per seat person-month (min and max are equal; kept for the report's columns). */
  priceMin: number;
  priceMax: number;
  /** The role's token rate (USD per seat person-month) and the line's capability multiplier. */
  tokenRate: number;
  capability: Capability;
  multiplier: number;
  /** The line's human effort saving (1 − AI PD ÷ baseline PD); token usage is reduced by the same share. */
  aiSaving: number;
  /** Seat or subscription part of the cost (min and max). */
  seatMin: number;
  seatMax: number;
  /** Token usage part (Enterprise only): seat person-months × token rate × multiplier; the estimate is the midpoint. */
  usage: number;
  usageMin: number;
  usageMax: number;
  min: number;
  max: number;
  /** e.g. "Premium seat" for Team, "Ultra" for Individual. */
  detail: string;
}

export interface PlanCost {
  plan: PricingPlan;
  label: string;
  /** One row per staffing line (dropped roles excluded), in the staffing order. */
  rows: PlanRoleCost[];
  people: number;
  seatMonths: number;
  /** Billing months on the AI timeline. */
  months: number;
  /** The plan's single figure: seats plus, for Enterprise, the token usage estimate. */
  estimate: number;
  min: number;
  max: number;
  notes: string[];
}

export const PLANS: PricingPlan[] = ["individual", "team", "enterprise"];

const EPS = 1e-9;
/** FTE just above a whole number from rounding (e.g. 2.000001) does not add a person. */
const SEAT_TOLERANCE = 1e-6;

export interface LineSeats {
  lineId: string;
  /** People needed per billing month. */
  monthly: number[];
  people: number;
  seatMonths: number;
}

/** A line's FTE in an AI plan week (0 outside its weeks). */
export function weekFte(a: AiTimelineLine, w: number): number {
  if (w < a.startWeek || w >= a.endWeek) return 0;
  return a.fte;
}

/** Counts whole people per billing month for each line: ceil(its highest weekly AI FTE in the month). */
export function lineSeats(lines: LineResult[], timeline: AiTimeline, cfg: EstimationConfig): LineSeats[] {
  const perMonth = cfg.pricing.weeksPerMonth;
  const months = Math.ceil(timeline.aiWeeks / perMonth - EPS);
  return lines.map((l) => {
    const a = timeline.lines.find((x) => x.lineId === l.line.id);
    const weekly = new Array<number>(timeline.aiWeeks).fill(0);
    if (a && a.fte > 0) for (let w = a.startWeek; w < a.endWeek && w < weekly.length; w++) weekly[w] = weekFte(a, w);
    const monthly = Array.from({ length: months }, (_, m) => {
      const peak = Math.max(0, ...weekly.slice(m * perMonth, (m + 1) * perMonth));
      return peak > EPS ? Math.ceil(peak - SEAT_TOLERANCE) : 0;
    });
    return { lineId: l.line.id, monthly, people: Math.max(0, ...monthly), seatMonths: monthly.reduce((x, y) => x + y, 0) };
  });
}

export function computePlanCosts(
  lines: LineResult[],
  roles: RoleResult[],
  timeline: AiTimeline,
  cfg: EstimationConfig,
  billing: Billing = cfg.pricing.defaultBilling,
): Record<PricingPlan, PlanCost> {
  const price = (x: { annualPerMonth: number; monthlyPerMonth: number }) => (billing === "annual" ? x.annualPerMonth : x.monthlyPerMonth);
  const seats = lineSeats(lines, timeline, cfg);
  const months = Math.ceil(timeline.aiWeeks / cfg.pricing.weeksPerMonth - EPS);
  const p = cfg.pricing;

  const perRole = (plan: PricingPlan): PlanRoleCost[] =>
    lines.map((l) => {
      const r = roles.find((x) => x.role === l.role)!;
      const rs = seats.find((s) => s.lineId === l.line.id)!;
      const { people, seatMonths, monthly: monthlyPeople } = rs;
      const rate = cfg.tokenRates[r.role];
      const multiplier = cfg.capabilityTokenMultiplier[l.capability];
      // Same saving as the human effort: a line that needs 75% fewer PD with AI also pays 75% less token usage.
      const aiSaving = l.baselinePD > 0 ? Math.max(0, 1 - l.adjustedPD / l.baselinePD) : 0;

      let priceMin = 0, priceMax = 0, usage = 0, usageMin = 0, usageMax = 0, detail = "";
      if (plan === "enterprise") {
        priceMin = priceMax = p.enterprise.seatPerMonth;
        // The estimate, and the configured range around it (enterpriseTokenMargin).
        usage = seatMonths * rate * multiplier * (1 - aiSaving);
        usageMin = usage * (1 - cfg.enterpriseTokenMargin.share);
        usageMax = usage * (1 + cfg.enterpriseTokenMargin.share);
        detail = "Enterprise seat + token usage";
      } else if (plan === "team") {
        const type = p.team.seatTypes[p.team.seatTypeByRole[r.role]];
        priceMin = priceMax = price(type);
        detail = type.name;
      } else {
        const sub = p.individual.plans[p.individual.planByRole[r.role]];
        priceMin = priceMax = price(sub);
        detail = sub.name;
      }
      const seatMin = seatMonths * priceMin;
      const seatMax = seatMonths * priceMax;
      return {
        lineId: l.line.id, title: l.line.title, role: r.role, people, seatMonths, monthlyPeople, priceMin, priceMax,
        tokenRate: rate, capability: l.capability, multiplier, aiSaving,
        seatMin, seatMax, usage, usageMin, usageMax, min: seatMin + usageMin, max: seatMax + usageMax, detail,
      };
    });

  const build = (plan: PricingPlan, label: string, notes: string[]): PlanCost => {
    const rs = perRole(plan);
    return {
      plan,
      label,
      rows: rs,
      people: rs.reduce((a, r) => a + r.people, 0),
      seatMonths: rs.reduce((a, r) => a + r.seatMonths, 0),
      months,
      estimate: rs.reduce((a, r) => a + r.seatMin + r.usage, 0),
      min: rs.reduce((a, r) => a + r.min, 0),
      max: rs.reduce((a, r) => a + r.max, 0),
      notes,
    };
  };

  const people = seats.reduce((a, s) => a + s.people, 0);
  const teamNotes = [p.team.note];
  if (people < p.team.minSeats) teamNotes.push(`Team needs at least ${p.team.minSeats} seats; this plan uses ${people}.`);
  if (people > p.team.maxSeats) teamNotes.push(`Team allows at most ${p.team.maxSeats} seats; this plan needs ${people}.`);
  const entNotes = [p.enterprise.note];
  if (people < p.enterprise.minSeats) {
    entNotes.push(`The project uses ${people} seats, below Enterprise's ${p.enterprise.minSeats}-seat minimum; only the project's seats are costed.`);
  }

  return {
    enterprise: build("enterprise", p.enterprise.label, entNotes),
    team: build("team", p.team.label, teamNotes),
    individual: build("individual", p.individual.label, [p.individual.note]),
  };
}

/**
 * The range shown for a plan. Enterprise: seats plus the token usage ∓ enterpriseTokenMargin. Team and Individual:
 * the fixed seat price ∓ tokenCostMargin.
 */
export function safetyRange(c: PlanCost, cfg: EstimationConfig): { min: number; max: number } {
  if (c.plan === "enterprise") return { min: c.min, max: c.max };
  const m = cfg.tokenCostMargin.share;
  return { min: c.estimate * (1 - m), max: c.estimate * (1 + m) };
}
