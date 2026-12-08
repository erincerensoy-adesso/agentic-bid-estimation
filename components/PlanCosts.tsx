"use client";

import type { Dispatch } from "react";
import type { CalcResult } from "@/lib/calc";
import { config as cfg } from "@/lib/config";
import { fmtUSD } from "@/lib/format";
import { PLANS, safetyRange } from "@/lib/pricing";
import type { Action } from "@/lib/state";
import type { Billing, PricingPlan } from "@/lib/types";

export const PLAN_SHORT: Record<PricingPlan, string> = {
  enterprise: "Enterprise",
  team: "Team",
  individual: "Individual",
};

const PLAN_NAME: Record<PricingPlan, string> = {
  enterprise: "Claude Enterprise",
  team: "Claude Team",
  individual: "Claude Individual",
};

/** Safety range around the fixed Team and Individual figures, in percent. */
const marginPct = Math.round(cfg.tokenCostMargin.share * 100);
const entPct = Math.round(cfg.enterpriseTokenMargin.share * 100);

const PLAN_BASIS: Record<PricingPlan, string> = {
  enterprise: "Seat fee + token usage",
  team: "Standard and Premium seats",
  individual: "Pro, Max or Ultra per role",
};

/** Three selectable plan cards; the chosen plan drives the headline cost and the role table. */
export function PlanCards({ result, plan, billing, dispatch }: {
  result: CalcResult;
  plan: PricingPlan;
  billing: Billing;
  dispatch: Dispatch<Action>;
}) {
  const costs = result.costs;
  if (!costs) return null;
  const sel = costs[plan];

  return (
    <section className="panel" aria-labelledby="plans-h">
      <div className="panel-head">
        <h2 id="plans-h">AI cost by Claude plan</h2>
        <label className="billing-toggle" title="Team and Individual prices for every role. Enterprise has one seat price.">
          <input
            type="checkbox"
            checked={billing === "annual"}
            onChange={(e) => dispatch({ type: "setBilling", billing: e.target.checked ? "annual" : "monthly" })}
          />
          Annual billing (all roles)
        </label>
      </div>
      <div className="plan-cards" role="radiogroup" aria-label="Claude plan">
        {PLANS.map((p) => {
          const c = costs[p];
          const on = p === plan;
          return (
            <button key={p} role="radio" aria-checked={on} className={`plan-card ${on ? "on" : ""}`} onClick={() => dispatch({ type: "setPricingPlan", plan: p })}>
              <span className="plan-top">
                <span className="plan-name">{PLAN_NAME[p]}</span>
                <span className="plan-dot" aria-hidden="true" />
              </span>
              <span className="plan-basis">{PLAN_BASIS[p]}</span>
              {p === "enterprise" ? (
                <>
                  <span className="plan-cost">
                    {fmtUSD(c.min)} <span>to {fmtUSD(c.max)}</span>
                  </span>
                  <span className="plan-band">Token usage ±{entPct}% · <strong className="est">Estimate {fmtUSD(c.estimate)}</strong></span>
                </>
              ) : (
                <>
                  <span className="plan-cost">{fmtUSD(c.estimate)}</span>
                  <span className="plan-band">±{marginPct}% safety range: {fmtUSD(safetyRange(c, cfg).min)} – {fmtUSD(safetyRange(c, cfg).max)}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      <section className="calc" aria-label={`${PLAN_NAME[plan]} cost per staffing line`}>
        <div className="table-wrap">
          <table className="roles-table calc-table">
            <thead>
              <tr>
                <th>Role (staffing line)</th>
                <th>People per month (M1–M{sel.months})</th>
                <th className="num">Seat person-months</th>
                <th className="num">Price per person-month</th>
                {plan === "enterprise" && (
                  <>
                    <th>Person capability</th>
                    <th className="num">Token rate per person-month</th>
                    <th className="num">Token rate per person-month with multiplier</th>
                    <th className="num" title="The line's effort saving with AI: 1 − AI PD ÷ baseline PD. Token usage is reduced by the same share.">AI saving</th>
                    <th className="num" title={`Seat person-months × token rate per person-month with multiplier × (1 − AI saving), ±${entPct}%`}>Token usage</th>
                  </>
                )}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {sel.rows.map((r) => (
                <tr key={r.lineId}>
                  <td>
                    {r.role}
                    <span className="line-sub">{plan === "enterprise" ? r.title : `${r.title} · ${r.detail}`}</span>
                  </td>
                  <td><MonthStrip values={r.monthlyPeople} role={r.role} /></td>
                  <td className="num strong">{r.seatMonths}</td>
                  <td className="num">{span(r.priceMin, r.priceMax)}</td>
                  {plan === "enterprise" && (
                    <>
                      <td><span className={`cap-chip ${r.capability === "AI Native" ? "native" : "adaptive"}`}>{r.capability}</span></td>
                      <td className="num">{fmtUSD(r.tokenRate)}</td>
                      <td className="num">
                        {fmtUSD(r.tokenRate * r.multiplier)}
                        <span className="line-sub">×{r.multiplier} {r.capability}</span>
                      </td>
                      <td className="num">{Math.round(r.aiSaving * 100)}%</td>
                      <td className="num">{span(r.usageMin, r.usageMax)}</td>
                    </>
                  )}
                  <td className="num strong">
                    {span(r.min, r.max)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td><MonthStrip values={sel.rows.reduce((acc, r) => acc.map((v, i) => v + (r.monthlyPeople[i] ?? 0)), new Array<number>(sel.months).fill(0))} role="the team" /></td>
                <td className="num">{sel.seatMonths}</td>
                <td></td>
                {plan === "enterprise" && (
                  <>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td className="num">{span(sum(sel.rows, "usageMin"), sum(sel.rows, "usageMax"))}</td>
                  </>
                )}
                <td className="num">
                  {plan === "enterprise" ? span(sel.min, sel.max) : fmtUSD(sel.estimate)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </section>
  );
}

/** People needed in each billing month, as numbered cells. */
function MonthStrip({ values, role }: { values: number[]; role: string }) {
  return (
    <span className="mstrip" role="img" aria-label={`People per month for ${role}: ${values.join(", ")}`}>
      {values.map((v, i) => (
        <i key={i} className={v ? "" : "zero"} title={`M${i + 1}: ${v}`}>
          {v}
        </i>
      ))}
    </span>
  );
}

function sum<K extends "usage" | "usageMin" | "usageMax">(rows: Record<K, number>[], k: K): number {
  return rows.reduce((a, r) => a + r[k], 0);
}

/** Compact range for the calculation table. */
function span(a: number, b: number): string {
  return Math.round(a) === Math.round(b) ? fmtUSD(a) : `${fmtUSD(a)}–${fmtUSD(b).replace("$", "")}`;
}
