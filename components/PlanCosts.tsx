"use client";

import type { Dispatch } from "react";
import type { CalcResult } from "@/lib/calc";
import { config as cfg } from "@/lib/config";
import { fmtUSD } from "@/lib/format";
import { PLANS } from "@/lib/pricing";
import type { Action } from "@/lib/state";
import type { PricingPlan } from "@/lib/types";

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

const PLAN_BASIS: Record<PricingPlan, string> = {
  enterprise: "Seat fee + token usage",
  team: "Standard and Premium seats",
  individual: "Max 5x to Max 20x per person",
};

/** Three selectable plan cards; the chosen plan drives the headline cost and the role table. */
export function PlanCards({ result, plan, dispatch }: { result: CalcResult; plan: PricingPlan; dispatch: Dispatch<Action> }) {
  const costs = result.costs;
  if (!costs) return null;
  const sel = costs[plan];

  return (
    <section className="panel" aria-labelledby="plans-h">
      <div className="panel-title">
        <h2 id="plans-h">AI cost by Claude plan</h2>
        <p>Choose the plan the bid will use. It drives the headline cost and the role table.</p>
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
              <span className="plan-cost">
                {fmtUSD(c.min)} <span>to {fmtUSD(c.max)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="footnote">
        Seats are counted per role: lines of the same role share people. Each billing month of {cfg.pricing.weeksPerMonth} weeks,
        a role needs its highest weekly AI FTE rounded up to whole people. Team and Individual plans have usage limits that
        heavy agentic work can reach.
      </p>

      <section className="calc" aria-labelledby="calc-h">
        <div className="panel-title">
          <h3 id="calc-h">How the {PLAN_NAME[plan]} cost is calculated</h3>
          <p className="calc-formula">
            {plan === "enterprise" ? (
              <>Cost = <b>seat person-months</b> × <b>seat price</b> + <b>AI FTE-months</b> × <b>token rate</b> × <b>AI token usage</b></>
            ) : (
              <>Cost = <b>seat person-months</b> × <b>price per person-month</b>. Min {plan === "team" ? "uses annual billing, max monthly billing" : "puts everyone on Max, max on Ultra (Max 20x)"}.</>
            )}
          </p>
        </div>
        <div className="table-wrap">
          <table className="roles-table calc-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>People per month (M1–M{sel.months})</th>
                <th className="num">Peak people</th>
                <th className="num">Seat person-months</th>
                {plan === "enterprise" ? (
                  <th className="num">Seats (× {fmtUSD(cfg.pricing.enterprise.seatPerMonth)})</th>
                ) : (
                  <>
                    <th className="num">Price per person-month</th>
                    <th className="num">Seats</th>
                  </>
                )}
                {plan === "enterprise" && (
                  <>
                    <th className="num">AI FTE-months</th>
                    <th className="num">Token rate</th>
                    <th className="num">AI usage</th>
                    <th className="num">Token usage</th>
                  </>
                )}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {sel.roles.map((r) => (
                <tr key={r.role}>
                  <td>
                    {r.role}
                    {plan === "team" && <span className="line-sub">{r.detail}</span>}
                  </td>
                  <td><MonthStrip values={r.monthlyPeople} role={r.role} /></td>
                  <td className="num">{r.people}</td>
                  <td className="num strong">{r.seatMonths}</td>
                  {plan !== "enterprise" && <td className="num">{span(r.priceMin, r.priceMax)}</td>}
                  <td className="num">{span(r.seatMin, r.seatMax)}</td>
                  {plan === "enterprise" && (
                    <>
                      <td className="num">{r.fteMonths.toFixed(1)}</td>
                      <td className="num">{span(r.tokenRateMin, r.tokenRateMax)}</td>
                      <td className="num">{Math.round(r.aiUsage * 100)}%</td>
                      <td className="num">{span(r.usageMin, r.usageMax)}</td>
                    </>
                  )}
                  <td className="num strong">{span(r.min, r.max)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td><MonthStrip values={sel.roles.reduce((acc, r) => acc.map((v, i) => v + (r.monthlyPeople[i] ?? 0)), new Array<number>(sel.months).fill(0))} role="the team" /></td>
                <td className="num">{sel.people}</td>
                <td className="num">{sel.seatMonths}</td>
                {plan !== "enterprise" && <td></td>}
                <td className="num">{span(sum(sel.roles, "seatMin"), sum(sel.roles, "seatMax"))}</td>
                {plan === "enterprise" && (
                  <>
                    <td className="num">{sum(sel.roles, "fteMonths").toFixed(1)}</td>
                    <td></td>
                    <td></td>
                    <td className="num">{span(sum(sel.roles, "usageMin"), sum(sel.roles, "usageMax"))}</td>
                  </>
                )}
                <td className="num">{span(sel.min, sel.max)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <ul className="notes-list">{sel.notes.map((n) => <li key={n}>{n}</li>)}</ul>

        <h3 className="lookup-h">Lookup table: {PLAN_NAME[plan]}</h3>
        <Lookup plan={plan} />
        <p className="side-text small">
          Prices from claude.com/pricing (checked 17 November 2026). All values are in config/estimation.config.json.
        </p>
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

function Lookup({ plan }: { plan: PricingPlan }) {
  const p = cfg.pricing;
  if (plan === "enterprise") {
    return (
      <div className="table-wrap">
        <table className="roles-table lookup-table">
          <thead>
            <tr><th>Role</th><th className="num">Seat (USD per person-month)</th><th className="num">Token rate min (USD per FTE-month)</th><th className="num">Token rate max</th></tr>
          </thead>
          <tbody>
            {cfg.roles.map((r) => (
              <tr key={r}>
                <td>{r}</td>
                <td className="num">{fmtUSD(p.enterprise.seatPerMonth)}</td>
                <td className="num">{fmtUSD(cfg.tokenRates[r].min)}</td>
                <td className="num">{fmtUSD(cfg.tokenRates[r].max)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (plan === "team") {
    return (
      <div className="table-wrap">
        <table className="roles-table lookup-table">
          <thead>
            <tr><th>Role</th><th>Seat type</th><th className="num">Annual billing (min)</th><th className="num">Monthly billing (max)</th></tr>
          </thead>
          <tbody>
            {cfg.roles.map((r) => {
              const t = p.team.seatTypes[p.team.seatTypeByRole[r]];
              return (
                <tr key={r}>
                  <td>{r}</td><td>{t.name}</td>
                  <td className="num">{fmtUSD(t.annualPerMonth)}</td>
                  <td className="num">{fmtUSD(t.monthlyPerMonth)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="roles-table lookup-table">
        <thead><tr><th>Subscription</th><th>Used for</th><th className="num">USD per person-month</th></tr></thead>
        <tbody>
          <tr><td>{p.individual.minPlan.name}</td><td>Min: everyone on this plan</td><td className="num">{fmtUSD(p.individual.minPlan.perMonth)}</td></tr>
          <tr><td>{p.individual.maxPlan.name}</td><td>Max: everyone on this plan</td><td className="num">{fmtUSD(p.individual.maxPlan.perMonth)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function sum<K extends "seatMin" | "seatMax" | "usageMin" | "usageMax" | "fteMonths">(rows: Record<K, number>[], k: K): number {
  return rows.reduce((a, r) => a + r[k], 0);
}

/** Compact range for the calculation table. */
function span(a: number, b: number): string {
  return Math.round(a) === Math.round(b) ? fmtUSD(a) : `${fmtUSD(a)}–${fmtUSD(b).replace("$", "")}`;
}

function range(a: number, b: number): string {
  return Math.round(a) === Math.round(b) ? fmtUSD(a) : `${fmtUSD(a)} – ${fmtUSD(b)}`;
}
