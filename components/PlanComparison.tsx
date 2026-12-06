"use client";

import type { Dispatch } from "react";
import { planComparison as pc } from "@/lib/config";
import { PLANS } from "@/lib/pricing";
import type { Action } from "@/lib/state";
import type { ComparisonMark, PricingPlan } from "@/lib/types";
import { PLAN_SHORT } from "./PlanCosts";

const MARK: Record<ComparisonMark, { icon: string; label: string }> = {
  yes: { icon: "✓", label: "Favourable" },
  partial: { icon: "~", label: "Partly" },
  no: { icon: "✕", label: "Not favourable" },
  info: { icon: "", label: "" },
};

/** Customer-facing security comparison: a summary (pros and cons per plan) and the detail rows; the chosen plan is highlighted. */
export function PlanComparison({ plan, dispatch }: { plan: PricingPlan; dispatch: Dispatch<Action> }) {
  return (
    <section className="panel" aria-labelledby="cmp-h">
      <div className="panel-title">
        <h2 id="cmp-h">Security and data protection by Claude plan</h2>
        <p>Source: {pc.source}.</p>
      </div>

      <h3 className="pc-part">Summary</h3>
      <div className="pc-cards">
        {PLANS.map((p) => {
          const d = pc.plans[p];
          const on = p === plan;
          return (
            <article key={p} className={`pc-card ${on ? "on" : ""}`} aria-current={on ? "true" : undefined}>
              <header>
                <button className="pc-pick" onClick={() => dispatch({ type: "setPricingPlan", plan: p })} aria-pressed={on}>
                  {PLAN_SHORT[p]}
                </button>
                <span className="pc-covers">{d.covers}</span>
              </header>
              <p className="pc-best"><b>Best for:</b> {d.bestFor}</p>
              <h3 className="pc-h pro">{d.buildsOn ? `Everything in ${PLAN_SHORT[d.buildsOn]}, plus` : "Includes"}</h3>
              <ul className="pc-list pro">{d.pros.map((t) => <li key={t}>{t}</li>)}</ul>
              <h3 className="pc-h con">Not included</h3>
              <ul className="pc-list con">{d.cons.map((t) => <li key={t}>{t}</li>)}</ul>
            </article>
          );
        })}
      </div>

      <h3 className="pc-part">Details</h3>
      <div className="table-wrap">
        <table className="roles-table pc-table">
          <thead>
            <tr>
              <th scope="col">Aspect</th>
              {PLANS.map((p) => (
                <th key={p} scope="col" className={p === plan ? "on" : ""}>{PLAN_SHORT[p]}<span className="line-sub">{pc.plans[p].covers}</span></th>
              ))}
            </tr>
          </thead>
          {pc.sections.map((s) => (
            <tbody key={s.title}>
              <tr className="pc-section"><th scope="rowgroup" colSpan={PLANS.length + 1}>{s.title}</th></tr>
              {s.rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {PLANS.map((p) => {
                    const c = r[p];
                    const m = MARK[c.mark];
                    return (
                      <td key={p} className={`pc-cell ${c.mark} ${p === plan ? "on" : ""}`}>
                        {m.icon && <span className="pc-mark" aria-label={m.label} title={m.label}>{m.icon}</span>}
                        {c.text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <p className="footnote">
        {pc.disclaimer} Sources: {pc.sources.join("; ")}.
      </p>
    </section>
  );
}
