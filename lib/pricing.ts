/**
 * AI cost under three Claude plans (pure, no I/O):
 * - enterprise: seat fee plus token usage at the per-role token rate; min / max = the usage estimate ∓ the safety margin
 * - team: seat based, Standard or Premium seat per role, at annual or monthly billing (one choice for all roles)
 * - individual: one Pro, Max or Ultra subscription per person, chosen per role (planByRole), at the same billing
 *
 * One cost row per staffing line, in the staffing order, so the cost tables match Staffing & Skills.
 * The AI timeline is cut into billing months of `weeksPerMonth` weeks; in each month a line needs
 * ceil(its highest weekly AI FTE in that month) people. Seat person-months = the sum over months.
 */
import type { AiTimeline, LineResult, RoleResult } from "./calc";
import type { Billing, EstimationConfig, PricingPlan, Role } from "./types";

/** One staffing line's cost under a plan. */
export interface PlanRoleCost {
  lineId: string;
  /** The line's title in the baseline, to tell lines of the same role apart. */
  title: string;
  role: Role;
  /** Most people the role needs in any billing month. */
  people: number;
  /** Seat person-months: people needed per billing month, summed. */
  seatMonths: number;
  /** People needed in each billing month of the AI timeline. */
  monthlyPeople: number[];
  /** AI-adjusted effort in FTE-months (what the token usage is based on). */
  fteMonths: number;
  /** Looked-up price per seat person-month (min and max are equal; kept for the report's columns). */
  priceMin: number;
  priceMax: number;
  /** Enterprise token usage inputs. */
  tokenRate: number;
  aiUsage: number;
  /** Seat or subscription part of the cost (min and max). */
  seatMin: number;
  seatMax: number;
  /** Token usage part (Enterprise only): the estimate, and the estimate ∓ the safety margin. */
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

/** Counts whole people per billing month for each line: ceil(its highest weekly AI FTE in the month). */
export function lineSeats(lines: LineResult[], timeline: AiTimeline, cfg: EstimationConfig): LineSeats[] {
  const perMonth = cfg.pricing.weeksPerMonth;
  const months = Math.ceil(timeline.aiWeeks / perMonth - EPS);
  return lines.map((l) => {
    const a = timeline.lines.find((x) => x.lineId === l.line.id);
    const weekly = new Array<number>(timeline.aiWeeks).fill(0);
    if (a && a.fte > 0) for (let w = a.startWeek; w < a.endWeek && w < weekly.length; w++) weekly[w] = a.fte;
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
  const margin = cfg.tokenCostMargin.share;
  const months = Math.ceil(timeline.aiWeeks / cfg.pricing.weeksPerMonth - EPS);
  const p = cfg.pricing;

  const perRole = (plan: PricingPlan): PlanRoleCost[] =>
    lines.map((l) => {
      const r = roles.find((x) => x.role === l.role)!;
      const rs = seats.find((s) => s.lineId === l.line.id)!;
      const { people, seatMonths, monthly: monthlyPeople } = rs;
      // The line's share of its role's token cost: level-of-effort lines at full usage, delivery lines at the role's.
      const fteMonths = l.adjustedPD / cfg.pdPerMonth;
      const lineTokens = r.rate * fteMonths * (l.followsProject ? 1 : r.deliveryUsage);
      let priceMin = 0, priceMax = 0, usage = 0, usageMin = 0, usageMax = 0, detail = "";
      if (plan === "enterprise") {
        priceMin = priceMax = p.enterprise.seatPerMonth;
        usage = lineTokens;
        usageMin = lineTokens * (1 - margin);
        usageMax = lineTokens * (1 + margin);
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
        lineId: l.line.id, title: l.line.title, role: r.role, people, seatMonths, monthlyPeople, fteMonths, priceMin, priceMax,
        tokenRate: r.rate, aiUsage: l.followsProject ? 1 : r.deliveryUsage,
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
 * The ±margin range shown next to a plan's single figure, to be safe. Enterprise: the estimate with its token usage
 * ∓ the margin. Team and Individual: the fixed seat price ∓ the margin.
 */
export function safetyRange(c: PlanCost, cfg: EstimationConfig): { min: number; max: number } {
  if (c.plan === "enterprise") return { min: c.min, max: c.max };
  const m = cfg.tokenCostMargin.share;
  return { min: c.estimate * (1 - m), max: c.estimate * (1 + m) };
}
