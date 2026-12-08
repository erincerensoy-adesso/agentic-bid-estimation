"use client";

import type { Dispatch } from "react";
import type { CalcResult } from "@/lib/calc";
import { config } from "@/lib/config";
import { fmt2, fmt3, fmtGain, fmtPD, fmtUSD } from "@/lib/format";
import type { Action, BidState } from "@/lib/state";
import { ExportButton } from "../ExportButton";
import { PlanComparison } from "../PlanComparison";
import { PLAN_SHORT, PlanCards } from "../PlanCosts";
import { PLANS, safetyRange } from "@/lib/pricing";

const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export function ResultsStep({ state, dispatch, result }: { state: BidState; dispatch: Dispatch<Action>; result: CalcResult }) {
  if (!result.ready) {
    return (
      <section>
        <h1>Results</h1>
        <div className="notice warn">
          <strong>Results and the Excel report are not available yet.</strong>
          <ul>{result.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      </section>
    );
  }

  const t = result.aiTimeline!;
  const { totals } = result;
  const plan = result.costs![state.pricingPlan];
  /** A role's cost on the chosen plan: its staffing lines summed. */
  const planRole = (role: string) =>
    plan.rows.filter((r) => r.role === role).reduce(
      (a, r) => ({ seatMin: a.seatMin + r.seatMin, usage: a.usage + r.usage, min: a.min + r.min, max: a.max + r.max }),
      { seatMin: 0, usage: 0, min: 0, max: 0 },
    );
  const lines = result.lines;
  const native = lines.filter((l) => l.capability === "AI Native").length;
  const adaptive = lines.filter((l) => l.capability === "AI Adaptive").length;
  const answered = config.survey.filter((q) => state.answers[q.id]?.level != null).length;
  const weeksSaved = t.baselineWeeks - t.aiWeeks;

  // What limits the AI duration, and what the next bottleneck would allow.
  const slowest = result.lines.find((l) => l.line.id === t.slowestLineId)!;
  const others = result.lines.filter((l) => l.activeWeeks > 0 && !l.followsProject && l.appliedGain > t.slowestGain + 1e-9);
  const followers = result.lines.filter((l) => l.followsProject && l.activeWeeks > 0);
  const next = others.length ? others.reduce((a, b) => (b.appliedGain < a.appliedGain ? b : a)) : null;
  const weeksWithoutSlowest = next ? Math.ceil(t.baselineWeeks / next.appliedGain - 1e-9) : null;
  const slowerLines = result.lines.filter((l) => l.activeWeeks > 0 && !l.followsProject && l.appliedGain < t.durationGain - 1e-9);

  const warnings = [...(result.blockingWarning ? [result.blockingWarning] : []), ...result.warnings];

  return (
    <section className="results">
      <div className="page-head">
        <div className="page-title">
          <h1>Results</h1>
          <p>
            {result.modelInEffect.model?.name} ({result.modelInEffect.tierLabel}) · {result.harnessInEffect?.name} · {lines.length} resource lines
          </p>
        </div>
        <ExportButton state={state} result={result} />
      </div>

      {result.blockingWarning && <div className="notice error">{result.blockingWarning}</div>}

      <div className="kpis" aria-label="Headline figures">
        <Kpi label="Effort" before={int.format(totals.fullBaselinePD)} after={int.format(totals.adjustedPD)} unit="PD">
          <strong>−{int.format(totals.fullPdSaved)} PD</strong> · {pct(totals.fullPdSaved, totals.fullBaselinePD)}% less effort
        </Kpi>
        <Kpi label="Duration" before={String(t.baselineWeeks)} after={String(t.aiWeeks)} unit="weeks">
          <strong>−{weeksSaved} weeks</strong> · {pct(weeksSaved, t.baselineWeeks)}% shorter
        </Kpi>
        <Kpi label="Overall gain" after={fmtGain(totals.fullGain)} accent />
        <div className="kpi kpi-cost-card">
          <div className="kpi-label">AI cost</div>
          <ul className="kpi-plans">
            {PLANS.map((p) => {
              const c = result.costs![p];
              const r = safetyRange(c, config);
              return (
                <li key={p}>
                  <span className="kpi-plan">{PLAN_SHORT[p]}</span>
                  <span className="kpi-est">{int.format(Math.round(c.estimate))} USD</span>
                  <span className="kpi-range">Between {int.format(Math.round(r.min))} – {int.format(Math.round(r.max))}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <section className="results-part" aria-labelledby="human-h">
        <h2 id="human-h" className="part-title">Human effort</h2>

      <section className="panel" aria-labelledby="roles-h">
        <div className="panel-title">
          <h2 id="roles-h">Gain per role</h2>
          <p>Drag a slider to override a role’s gain ({config.slider.min}x–{config.slider.max}x). It changes the AI effort and timeline, and through them the seats.</p>
        </div>
        <div className="table-wrap">
          <table className="roles-table">
            <thead>
              <tr>
                <th>Role</th>
                <th className="num">Baseline PD</th>
                <th className="num">Complexity</th>
                <th>Gain</th>
                <th className="num">AI PD</th>
                <th className="num">Saved</th>
                <th className="num">AI cost · {PLAN_SHORT[state.pricingPlan]}</th>
              </tr>
            </thead>
            <tbody>
              {result.roles.map((r) => (
                <tr key={r.role} className={r.overridden ? "overridden" : ""}>
                  <td className="role">{r.role}</td>
                  <td className="num">{fmtPD(r.baselinePD)}</td>
                  <td className="num muted-num">{fmt3(r.complexity)}</td>
                  <td>
                    {r.followsProject ? (
                      <div className="gain-cell">
                        <output>{fmtGain(r.appliedGain)}</output>
                        <span className="hint">Follows project length: baseline staffing for the AI duration</span>
                      </div>
                    ) : (
                    <div className="gain-cell">
                      <input
                        type="range"
                        min={config.slider.min}
                        max={config.slider.max}
                        step={config.slider.step}
                        value={r.appliedGain}
                        onChange={(e) => dispatch({ type: "setOverride", role: r.role, gain: Number(e.target.value) })}
                        aria-label={`Gain for ${r.role}`}
                      />
                      <output>{fmtGain(r.appliedGain)}</output>
                      {r.overridden && (
                        <>
                          <button className="btn tiny" onClick={() => dispatch({ type: "setOverride", role: r.role, gain: null })}>Reset</button>
                          <span className="hint">computed {fmtGain(r.computedGain)}</span>
                        </>
                      )}
                      {result.lines.some((l) => l.role === r.role && l.followsProject) && (
                        <span className="hint">
                          {result.lines.filter((l) => l.role === r.role && l.followsProject).map((l) => l.line.title).join(", ")} follows project length
                        </span>
                      )}
                    </div>
                    )}
                  </td>
                  <td className="num">{fmtPD(r.adjustedPD)}</td>
                  <td className="num">{fmtPD(r.pdSaved)}</td>
                  <td className="num">{costText(planRole(r.role), plan.plan === "enterprise")}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{fmtPD(totals.baselinePD)}</td>
                <td></td>
                <td>{fmtGain(totals.overallGain)}</td>
                <td className="num">{fmtPD(totals.adjustedPD)}</td>
                <td className="num">{fmtPD(totals.pdSaved)}</td>
                <td className="num">{costText({ seatMin: plan.estimate, usage: 0, min: plan.min, max: plan.max }, plan.plan === "enterprise")}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {state.droppedLineIds.length > 0 && (
        <p className="notice warn">
          Dropped from the agentic process:{" "}
          <strong>
            {state.timeline!.lines.filter((l) => state.droppedLineIds.includes(l.id)).map((l) => (l.role ? `${l.title} (${l.role})` : l.title)).join(", ")}
          </strong>
          . Their{" "}
          {int.format(totals.droppedPD)} baseline PD are no longer needed: the headline effort counts them as saved, and the
          role table, AI timeline and AI cost leave them out. Change it in Staffing &amp; Skills.
        </p>
      )}

      <div className="insight">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" />
        </svg>
        <p>
          {t.durationRule === "slowestLine" ? (
            <>
              The AI duration is set by the slowest delivery line,{" "}
              <strong>{slowest.line.techDomain} · {slowest.line.title} at {fmtGain(slowest.appliedGain)}</strong>.
              {next && weeksWithoutSlowest != null && weeksWithoutSlowest < t.aiWeeks && (
                <> Without it, the next slowest line ({next.line.techDomain} · {next.line.title} at {fmtGain(next.appliedGain)}) would allow about {weeksWithoutSlowest} weeks.</>
              )}
            </>
          ) : (
            <>
              The delivery lines’ effort-weighted gain is <strong>{fmtGain(t.effortGain)}</strong>
              {Math.abs(t.durationGain - t.effortGain) > 1e-9 && (
                <>; the calendar shrinks less than the effort (handovers, approvals, dependencies), by{" "}
                <strong>{fmtGain(t.durationGain)}</strong></>
              )}
              : {t.baselineWeeks} ÷ {fmtGain(t.durationGain)} → {t.aiWeeks} weeks.
              {slowerLines.length > 0 && (
                <> {slowerLines.map((l) => `${l.line.title} (${fmtGain(l.appliedGain)})`).join(", ")} {slowerLines.length === 1 ? "is" : "are"} slower than that, so {slowerLines.length === 1 ? "it gets" : "they get"} more people in {slowerLines.length === 1 ? "its" : "their"} window instead of stretching the plan.</>
              )}
            </>
          )}
          {followers.length > 0 && (
            <>
              {" "}{followers.map((l) => l.line.title).join(", ")} {followers.length === 1 ? "follows" : "follow"} the project length: baseline
              staffing for the {t.aiWeeks} AI weeks, without setting them.
            </>
          )}
        </p>
      </div>

      <div className="split">
        <section className="panel effort" aria-labelledby="effort-h">
          <div className="panel-head">
            <h2 id="effort-h">Effort by role</h2>
            <div className="legend" aria-hidden="true">
              <span><i className="sw base" />Baseline PD</span>
              <span><i className="sw ai" />AI-adjusted PD</span>
            </div>
          </div>
          <EffortBars roles={result.roles} />
        </section>

        <section className="panel inputs" aria-labelledby="inputs-h">
          <h2 id="inputs-h">Inputs in effect</h2>
          <dl>
            <div><dt>Best allowed model</dt><dd>{result.modelInEffect.model?.name}</dd></div>
            <div><dt>Model tier · M</dt><dd>{result.modelInEffect.tierLabel} · {result.modelInEffect.M.toFixed(2)}</dd></div>
            <div><dt>Harness</dt><dd>{result.harnessInEffect?.name}</dd></div>
            <div><dt>H</dt><dd>{result.H.toFixed(2)}</dd></div>
            <div><dt>People</dt><dd>{native} AI Native · {adaptive} AI Adaptive</dd></div>
            <div><dt>Survey</dt><dd>{answered} of {config.survey.length} answered</dd></div>
          </dl>
          {warnings.length === 0 ? (
            <div className="status ok">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              No warnings
            </div>
          ) : (
            <ul className="status warn-list">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
        </section>
      </div>

      <section className="panel" aria-labelledby="timeline-h">
        <div className="panel-head">
          <h2 id="timeline-h">AI timeline</h2>
          <div className="legend" aria-hidden="true">
            <span><i className="sw bar-base" />Baseline ({t.baselineWeeks} weeks)</span>
            <span><i className="sw bar-ai" />AI plan ({t.aiWeeks} weeks), FTE per week</span>
          </div>
        </div>
        <Gantt result={result} />
        <p className="footnote">Client-side waiting time (approvals, test cycles) is not modelled.</p>
      </section>

      <details className="panel">
        <summary>Resource lines</summary>
        <div className="table-wrap">
          <table className="roles-table">
            <thead>
              <tr>
                <th>Tech domain</th><th>Title</th><th>Role</th><th>Person capability</th>
                <th className="num">Baseline PD</th><th className="num">Gain</th><th className="num">AI PD</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.line.id}>
                  <td>{l.line.techDomain}</td><td>{l.line.title}</td><td>{l.role}</td><td>{l.capability}</td>
                  <td className="num">{fmtPD(l.baselinePD)}</td><td className="num">{fmtGain(l.appliedGain)}</td><td className="num">{fmtPD(l.adjustedPD)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      </section>

      <section className="results-part" aria-labelledby="token-h">
        <h2 id="token-h" className="part-title">Token costs</h2>

      <PlanCards result={result} plan={state.pricingPlan} billing={state.billing} dispatch={dispatch} />

      <PlanComparison plan={state.pricingPlan} dispatch={dispatch} />
      </section>

      {state.prefill.state === "running" && <p className="footnote">The RFP pre-fill is still running; survey answers may change.</p>}
    </section>
  );
}

/** Enterprise is a range (token rates by role and capability); Team and Individual are one fixed figure. */
function costText(c: { seatMin: number; usage: number; min: number; max: number }, range: boolean): string {
  return range ? `${fmtUSD(c.min)} – ${fmtUSD(c.max)}` : fmtUSD(c.seatMin + c.usage);
}

function Kpi({ label, before, after, unit, accent, children }: {
  label: string; before?: string; after: string; unit?: string; accent?: boolean; children?: React.ReactNode;
}) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-figure">
        {before && <span className="kpi-before"><span className="sr-only">from </span><s>{before}</s><span className="sr-only"> to</span></span>}
        <span className={`kpi-value ${accent ? "accent" : ""}`}>{after}</span>
        {unit && <span className="kpi-unit">{unit}</span>}
      </div>
      {children && <div className="kpi-sub">{children}</div>}
    </div>
  );
}

function EffortBars({ roles }: { roles: CalcResult["roles"] }) {
  const max = Math.max(1, ...roles.map((r) => r.baselinePD));
  const w = (v: number) => `${Math.max(0.5, (v / max) * 82).toFixed(2)}%`;
  return (
    <ul className="effort-bars">
      {roles.map((r) => (
        <li key={r.role}>
          <span className="eb-role">{r.role}</span>
          <span className="eb-bars">
            <span className="eb-row"><span className="eb-bar base" style={{ width: w(r.baselinePD) }} /><span className="eb-val">{int.format(r.baselinePD)}</span></span>
            <span className="eb-row"><span className="eb-bar ai" style={{ width: w(r.adjustedPD) }} /><span className="eb-val strong">{fmtPD(r.adjustedPD)}</span></span>
          </span>
          <span className="eb-gain">{fmtGain(r.appliedGain)}</span>
        </li>
      ))}
    </ul>
  );
}

function Gantt({ result }: { result: CalcResult }) {
  const t = result.aiTimeline!;
  const active = result.lines.filter((l) => l.activeWeeks > 0);
  const start0 = Math.min(...active.map((l) => l.start));
  const N = t.baselineWeeks;
  const pos = (w: number) => `${((w / N) * 100).toFixed(2)}%`;
  const ticks = [...new Set([1, Math.round(N / 4), Math.round(N / 2), Math.round((3 * N) / 4), N])].filter((w) => w >= 1);
  return (
    <div className="table-wrap">
      <div className="gantt" role="table" aria-label="Baseline and AI timeline per resource line">
        <div className="g-row g-axis" role="row">
          <span role="columnheader"><span className="sr-only">Resource line</span></span>
          <span className="g-track" role="columnheader" aria-label="Weeks">
            <span className="g-scale">
              {ticks.map((w) => <span key={w} className="g-tick" style={{ left: pos(w - 0.5) }}>W{w}</span>)}
            </span>
          </span>
        </div>
        {active.map((l) => {
          const a = t.lines.find((x) => x.lineId === l.line.id)!;
          const label = `Baseline W${l.start - start0 + 1}–W${l.end - start0}; AI plan W${a.startWeek + 1}–W${a.endWeek} at ${fmt2(a.fte)} FTE`;
          return (
            <div className="g-row" role="row" key={l.line.id}>
              <span className="g-label" role="rowheader">
                <span className="g-title">{l.line.title}</span>
                <span className="g-sub">{l.line.techDomain}{l.capability === "AI Adaptive" ? " · AI Adaptive" : ""} · {l.followsProject ? "follows project length" : fmtGain(l.appliedGain)}</span>
              </span>
              <span className="g-track" role="cell" aria-label={label}>
                <span className="g-scale">
                  <span className="g-base" style={{ left: pos(l.start - start0), width: pos(l.end - l.start) }} />
                  <span className="g-ai" style={{ left: pos(a.startWeek), width: pos(a.endWeek - a.startWeek) }} />
                  <span className="g-fte" style={{ left: `calc(${pos(a.endWeek)} + 8px)` }}>{fmt2(a.fte)} FTE</span>
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
