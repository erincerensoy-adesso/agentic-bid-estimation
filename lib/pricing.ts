/**
 * AI cost under three Claude plans (pure, no I/O):
 * - enterprise: seat fee plus token usage at the per-role token rates
 * - team: seat based, Standard or Premium seat per role; min = annual billing, max = monthly billing
 * - individual: one Max (min) or Ultra / Max 20x (max) subscription per person
 *
 * Seats are counted per role, not per resource line: lines of the same role share people.
 * The AI timeline is cut into billing months of `weeksPerMonth` weeks; in each month a role needs
 * ceil(its highest weekly AI FTE in that month) people. Seat person-months = the sum over months.
 */
import type { AiTimeline, LineResult, RoleResult } from "./calc";
import type { EstimationConfig, PricingPlan, Role } from "./types";

export interface PlanRoleCost {
  role: Role;
  /** Most people the role needs in any billing month. */
  people: number;
  /** Seat person-months: people needed per billing month, summed. */
  seatMonths: number;
  /** People needed in each billing month of the AI timeline. */
  monthlyPeople: number[];
  /** AI-adjusted effort in FTE-months (what the token usage is based on). */
  fteMonths: number;
  /** Looked-up price per seat person-month (min and max). */
  priceMin: number;
  priceMax: number;
  /** Enterprise token usage inputs. */
  tokenRateMin: number;
  tokenRateMax: number;
  aiUsage: number;
  /** Seat or subscription part of the cost (min and max). */
  seatMin: number;
  seatMax: number;
  /** Token usage part (Enterprise only). */
  usageMin: number;
  usageMax: number;
  min: number;
  max: number;
  /** e.g. "Premium seat" for Team. */
  detail: string;
}

export interface PlanCost {
  plan: PricingPlan;
  label: string;
  roles: PlanRoleCost[];
  people: number;
  seatMonths: number;
  /** Billing months on the AI timeline. */
  months: number;
  min: number;
  max: number;
  notes: string[];
}

export const PLANS: PricingPlan[] = ["enterprise", "team", "individual"];

const EPS = 1e-9;
/** FTE just above a whole number from rounding (e.g. 2.000001) does not add a person. */
const SEAT_TOLERANCE = 1e-6;

export interface RoleSeats {
  role: Role;
  /** People needed per billing month. */
  monthly: number[];
  people: number;
  seatMonths: number;
}

/** Pools the AI FTE of each role's lines week by week, then counts whole people per billing month. */
export function roleSeats(lines: LineResult[], timeline: AiTimeline, cfg: EstimationConfig): RoleSeats[] {
  const perMonth = cfg.pricing.weeksPerMonth;
  const months = Math.ceil(timeline.aiWeeks / perMonth - EPS);
  const byRole = new Map<Role, number[]>();
  for (const l of lines) {
    const a = timeline.lines.find((x) => x.lineId === l.line.id);
    if (!a || a.fte <= 0) continue;
    const weekly = byRole.get(l.role) ?? new Array<number>(timeline.aiWeeks).fill(0);
    for (let w = a.startWeek; w < a.endWeek && w < weekly.length; w++) weekly[w] += a.fte;
    byRole.set(l.role, weekly);
  }
  return [...byRole].map(([role, weekly]) => {
    const monthly = Array.from({ length: months }, (_, m) => {
      const peak = Math.max(0, ...weekly.slice(m * perMonth, (m + 1) * perMonth));
      return peak > EPS ? Math.ceil(peak - SEAT_TOLERANCE) : 0;
    });
    return { role, monthly, people: Math.max(0, ...monthly), seatMonths: monthly.reduce((a, b) => a + b, 0) };
  });
}

export function computePlanCosts(
  lines: LineResult[],
  roles: RoleResult[],
  timeline: AiTimeline,
  cfg: EstimationConfig,
): Record<PricingPlan, PlanCost> {
  const seats = roleSeats(lines, timeline, cfg);
  const months = Math.ceil(timeline.aiWeeks / cfg.pricing.weeksPerMonth - EPS);
  const p = cfg.pricing;

  const perRole = (plan: PricingPlan): PlanRoleCost[] =>
    roles.map((r) => {
      const rs = seats.find((s) => s.role === r.role);
      const people = rs?.people ?? 0;
      const seatMonths = rs?.seatMonths ?? 0;
      const monthlyPeople = rs?.monthly ?? new Array<number>(months).fill(0);
      let priceMin = 0, priceMax = 0, usageMin = 0, usageMax = 0, detail = "";
      if (plan === "enterprise") {
        priceMin = priceMax = p.enterprise.seatPerMonth;
        usageMin = r.tokenCostMin;
        usageMax = r.tokenCostMax;
        detail = "Enterprise seat + token usage";
      } else if (plan === "team") {
        const type = p.team.seatTypes[p.team.seatTypeByRole[r.role]];
        priceMin = type.annualPerMonth;
        priceMax = type.monthlyPerMonth;
        detail = type.name;
      } else {
        priceMin = p.individual.minPlan.perMonth;
        priceMax = p.individual.maxPlan.perMonth;
        detail = `${p.individual.minPlan.name} – ${p.individual.maxPlan.name}`;
      }
      const seatMin = seatMonths * priceMin;
      const seatMax = seatMonths * priceMax;
      return {
        role: r.role, people, seatMonths, monthlyPeople, fteMonths: r.fteMonths, priceMin, priceMax,
        tokenRateMin: r.rateMin, tokenRateMax: r.rateMax, aiUsage: r.aiUsage,
        seatMin, seatMax, usageMin, usageMax, min: seatMin + usageMin, max: seatMax + usageMax, detail,
      };
    });

  const build = (plan: PricingPlan, label: string, notes: string[]): PlanCost => {
    const rs = perRole(plan);
    return {
      plan,
      label,
      roles: rs,
      people: rs.reduce((a, r) => a + r.people, 0),
      seatMonths: rs.reduce((a, r) => a + r.seatMonths, 0),
      months,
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
