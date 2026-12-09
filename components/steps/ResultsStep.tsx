"use client";

import { useState, type Dispatch } from "react";
import type { CalcResult } from "@/lib/calc";
import { config } from "@/lib/config";
import { fmt2, fmt3, fmtGain, fmtPD } from "@/lib/format";
import type { Action, BidState } from "@/lib/state";
import type { Role } from "@/lib/types";
import { ExportButton } from "../ExportButton";
import { PlanComparison } from "../PlanComparison";
import { PLAN_SHORT, PlanCards } from "../PlanCosts";
import { PLANS, safetyRange } from "@/lib/pricing";

const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** Calendar months (52 weeks = 12 months), one decimal: 58 weeks → 13.4. */
const months = (weeks: number) => (Math.round((weeks * 12 * 10) / 52) / 10).toFixed(1);
/** FTE in staffable steps: 0.5, 1, 1.2. */
const fmtFte = (f: number) => String(Math.round(f * 100) / 100);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export function ResultsStep({ state, dispatch, result }: { state: BidState; dispatch: Dispatch<Action>; result: CalcResult }) {
  if (!result.ready) {
    return (
      <section>
        <h1>Summary</h1>
        <div className="notice warn">
          <strong>The summary and the Excel report are not available yet.</strong>
          <ul>{result.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      </section>
    );
  }

  const t = result.aiTimeline!;
  const { totals } = result;
  const lines = result.lines;
  const native = lines.filter((l) => l.capability === "AI Native").length;
  const adaptive = lines.filter((l) => l.capability === "AI Adaptive").length;
  const answered = config.survey.filter((q) => state.answers[q.id]?.level != null).length;
  const weeksSaved = t.baselineWeeks - t.aiWeeks;
  const roundingPD = result.lines.reduce((a, l) => a + Math.max(0, l.adjustedPD - l.requiredPD), 0);


  return (
    <section className="results">
      <div className="page-head">
        <div className="page-title">
          <h1>Summary</h1>
          <p>
            {result.modelInEffect.model?.name} ({result.modelInEffect.tierLabel}) · {result.harnessInEffect?.name} · {lines.length} resource lines
          </p>
        </div>
        <ExportButton state={state} result={result} />
      </div>

      {result.blockingWarning && <div className="notice error">{result.blockingWarning}</div>}

      <div className="kpis" aria-label="Headline figures">
        <Kpi to="effort-duration" label="Effort" before={int.format(totals.fullBaselinePD)} after={int.format(totals.adjustedPD)} unit="PD">
          <strong>−{int.format(totals.fullPdSaved)} PD</strong> · {pct(totals.fullPdSaved, totals.fullBaselinePD)}% less effort
        </Kpi>
        <Kpi to="effort-duration" label="Duration" before={String(t.baselineWeeks)} after={String(t.aiWeeks)} unit="weeks">
          <strong>−{weeksSaved} weeks</strong> · {pct(weeksSaved, t.baselineWeeks)}% shorter
          <span className="kpi-months">≈ {months(t.aiWeeks)} months, from {months(t.baselineWeeks)}</span>
        </Kpi>
        <Kpi to="effort-duration" label="Overall gain" after={fmtGain(totals.fullGain)} accent />
        <a className="kpi kpi-link kpi-cost-card" href="#token-costs" onClick={(e) => jumpTo(e, "token-costs")}>
          <div className="kpi-label">Token costs</div>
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
        </a>
      </div>

      <section className="results-part" id="effort-duration" aria-labelledby="human-h">
        <h2 id="human-h" className="part-title">Effort &amp; Duration</h2>

      <RolePlan result={result} dispatch={dispatch} roundingPD={roundingPD} />

      <div className="split">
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
        </section>
      </div>

      </section>

      <section className="results-part" id="token-costs" aria-labelledby="token-h">
        <h2 id="token-h" className="part-title">Token costs</h2>

      <PlanCards result={result} plan={state.pricingPlan} billing={state.billing} dispatch={dispatch} />

      <PlanComparison plan={state.pricingPlan} bidName={state.bidName} dispatch={dispatch} />
      </section>

      {state.prefill.state === "running" && <p className="footnote">The RFP pre-fill is still running; survey answers may change.</p>}
    </section>
  );
}

/** Scrolls to a details section without changing the URL. */
function jumpTo(e: React.MouseEvent, id: string) {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function Kpi({ to, label, before, after, unit, accent, children }: {
  to: string; label: string; before?: string; after: string; unit?: string; accent?: boolean; children?: React.ReactNode;
}) {
  return (
    <a className="kpi kpi-link" href={`#${to}`} onClick={(e) => jumpTo(e, to)}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-figure">
        {before && <span className="kpi-before"><span className="sr-only">from </span><s>{before}</s><span className="sr-only"> to</span></span>}
        <span className={`kpi-value ${accent ? "accent" : ""}`}>{after}</span>
        {unit && <span className="kpi-unit">{unit}</span>}
      </div>
      {children && <div className="kpi-sub">{children}</div>}
    </a>
  );
}

/** A gain slider (role or line), bounded by the role's range. */
function GainSlider({ role, value, label, onChange }: { role: Role; value: number; label: string; onChange: (g: number) => void }) {
  const max = config.gainRanges[role].maxGain;
  return (
    <input
      type="range"
      min={config.slider.min}
      max={max}
      step={config.slider.step}
      value={Math.min(value, max)}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={`${label}, ${config.slider.min}x to ${max}x`}
    />
  );
}

/**
 * Effort and timeline. Legend toggles: Baseline (traditional staffing, the lines as they are), AI plan (lines grouped
 * by the agentic roles of Staffing & Skills, with gain sliders per role and per line) and Details (complexity, domain,
 * capability and the slider limits).
 */
function RolePlan({ result, dispatch, roundingPD }: { result: CalcResult; dispatch: Dispatch<Action>; roundingPD: number }) {
  const [showBase, setShowBase] = useState(true);
  const [showAi, setShowAi] = useState(true);
  const [details, setDetails] = useState(false);
  const t = result.aiTimeline!;
  const active = result.lines.filter((l) => l.activeWeeks > 0);
  const start0 = Math.min(...active.map((l) => l.start));
  const N = t.baselineWeeks;
  const pos = (w: number) => `${((w / N) * 100).toFixed(2)}%`;
  const ticks = [...new Set([1, Math.round(N / 4), Math.round(N / 2), Math.round((3 * N) / 4), N])].filter((w) => w >= 1);
  const totals = result.totals;
  // At least one of the timelines stays on.
  const toggleBase = () => (showBase && !showAi ? (setShowAi(true), setShowBase(false)) : setShowBase(!showBase));
  const toggleAi = () => (showAi && !showBase ? (setShowBase(true), setShowAi(false)) : setShowAi(!showAi));
  const baselineOnly = !showAi;

  const axis = (
    <div className="g-row g-axis" role="row">
      <span role="columnheader"><span className="sr-only">{baselineOnly ? "Resource line" : "Role and resource line"}</span></span>
      <span className="g-track" role="columnheader" aria-label="Weeks">
        <span className="g-scale">
          {ticks.map((w) => <span key={w} className="g-tick" style={{ left: pos(w - 0.5) }}>W{w}</span>)}
        </span>
      </span>
      <span className="g-effort" role="columnheader">{baselineOnly ? "Baseline PD" : showBase ? "PD · baseline → AI" : "AI PD"}</span>
    </div>
  );

  const baseBar = (l: (typeof active)[number]) => (
    <span className="g-base" style={{ left: pos(l.start - start0), width: pos(l.end - l.start) }} />
  );

  return (
    <section className="panel" aria-labelledby="plan-h">
      <div className="panel-head">
        <h2 id="plan-h">{baselineOnly ? "Traditional staffing" : "Effort and timeline by role"}</h2>
        <div className="legend legend-toggles" role="group" aria-label="Show on the chart">
          <button type="button" className="legend-btn" aria-pressed={showBase} onClick={toggleBase}>
            <i className="sw bar-base" />Baseline ({t.baselineWeeks} weeks)
          </button>
          <button type="button" className="legend-btn" aria-pressed={showAi} onClick={toggleAi}>
            <i className="sw bar-ai" />AI plan ({t.aiWeeks} weeks), FTE
          </button>
          <button type="button" className="legend-btn" aria-pressed={details} onClick={() => setDetails(!details)}>
            <i className="sw sw-details" />Details
          </button>
        </div>
      </div>
      <div className="table-wrap">
        {baselineOnly ? (
          <div className="gantt role-plan base-only" role="table" aria-label="Traditional staffing per resource line">
            {axis}
            {active.map((l) => (
              <div className="g-row g-line g-flat" role="row" key={l.line.id}>
                <span className="g-label" role="rowheader">
                  <span className="g-title">{l.line.title}</span>
                  {details && <span className="g-sub">{[l.line.techDomain, l.line.name].filter(Boolean).join(" · ")}</span>}
                </span>
                <span className="g-track" role="cell" aria-label={`W${l.start - start0 + 1}–W${l.end - start0} at ${fmt2(l.avgBaselineFte)} FTE on average`}>
                  <span className="g-scale">
                    {baseBar(l)}
                    <span className="g-fte" style={{ left: `calc(${pos(l.end - start0)} + 8px)` }}>{fmt2(l.avgBaselineFte)} FTE</span>
                  </span>
                </span>
                <span className="g-effort" role="cell"><span className="g-pd"><strong>{int.format(l.baselinePD)}</strong></span></span>
              </div>
            ))}
            <div className="g-row g-total" role="row">
              <span className="g-label" role="rowheader"><span className="g-title">Total</span></span>
              <span role="cell" className="g-sub"><strong>{t.baselineWeeks} weeks</strong></span>
              <span className="g-effort" role="cell"><span className="g-pd"><strong>{int.format(totals.baselinePD)}</strong></span></span>
            </div>
          </div>
        ) : (
          <div className="gantt role-plan" role="table" aria-label="Gain, effort, FTE and timeline per role and resource line">
            {axis}
            {result.roles.map((r) => {
              const lines = active.filter((l) => l.role === r.role);
              if (lines.length === 0) return null;
              const delivery = lines.filter((l) => !l.followsProject);
              const perLine = delivery.length > 1;
              return (
                <div className="g-group" role="rowgroup" key={r.role}>
                  <div className={`g-row g-role ${r.overridden ? "overridden" : ""}`} role="row">
                    <span className="g-label" role="rowheader">
                      <span className="g-title">{r.role}</span>
                      {details && <span className="g-sub">Complexity {fmt3(r.complexity)} · computed {fmtGain(r.computedGain)}</span>}
                    </span>
                    <span role="cell">
                      {r.followsProject ? (
                        <div className="gain-cell">
                          <output>{fmtGain(r.appliedGain)}</output>
                          <span className="hint">Follows project length: baseline staffing for the AI duration</span>
                        </div>
                      ) : (
                        <div className="gain-cell">
                          <GainSlider role={r.role} value={r.appliedGain} label={`Gain for ${r.role}`}
                            onChange={(g) => dispatch({ type: "setOverride", role: r.role, gain: g })} />
                          <output>{fmtGain(r.appliedGain)}</output>
                          {r.overridden && (
                            <button className="btn tiny" onClick={() => {
                              dispatch({ type: "setOverride", role: r.role, gain: null });
                            }}>Reset</button>
                          )}
                          {details && <span className="hint">max {fmtGain(config.gainRanges[r.role].maxGain)}</span>}
                        </div>
                      )}
                    </span>
                    <span className="g-effort" role="cell">
                      <span className="g-pd">{showBase && <span className="g-was">{int.format(r.baselinePD)} →</span>} <strong>{fmtPD(r.adjustedPD)}</strong></span>
                      {details && <span className="g-sub">−{fmtPD(r.pdSaved)} PD saved</span>}
                    </span>
                  </div>
                  {lines.map((l) => {
                    const a = t.lines.find((x) => x.lineId === l.line.id)!;
                    const label = `Baseline W${l.start - start0 + 1}–W${l.end - start0} at ${fmt2(l.avgBaselineFte)} FTE; AI plan W${a.startWeek + 1}–W${a.endWeek} at ${fmt2(a.fte)} FTE`;
                    const rounding = l.adjustedPD - l.requiredPD;
                    return (
                      <div className={`g-row g-line ${l.overridden ? "overridden" : ""}`} role="row" key={l.line.id}>
                        <span className="g-label" role="rowheader">
                          <span className="g-name">{l.line.title}</span>
                          {perLine && !l.followsProject && (
                            <span className="gain-cell line-gain">
                              <GainSlider role={l.role} value={l.appliedGain} label={`Gain for ${l.line.title}`}
                                onChange={(g) => dispatch({ type: "setLineOverride", lineId: l.line.id, gain: g })} />
                              <output>{fmtGain(l.appliedGain)}</output>
                              {l.overridden && (
                                <button className="btn tiny" onClick={() => dispatch({ type: "setLineOverride", lineId: l.line.id, gain: null })}>Reset</button>
                              )}
                            </span>
                          )}
                          {details && (
                            <span className="g-sub">
                              {l.line.techDomain}{l.capability === "AI Adaptive" ? " · AI Adaptive" : ""} · {l.followsProject ? "follows project length" : `computed ${fmtGain(l.computedGain)}`}
                            </span>
                          )}
                        </span>
                        <span className="g-track" role="cell" aria-label={label}>
                          <span className="g-scale">
                            {showBase && baseBar(l)}
                            <span className="g-ai" style={{ left: pos(a.startWeek), width: pos(a.endWeek - a.startWeek) }} />
                            <span className="g-fte" style={{ left: `calc(${pos(a.endWeek)} + 8px)` }}>{fmtFte(a.fte)} FTE</span>
                          </span>
                        </span>
                        <span className="g-effort" role="cell">
                          {lines.length > 1 && (
                            <span className="g-pd">{showBase && <span className="g-was">{int.format(l.baselinePD)} →</span>} {fmtPD(l.adjustedPD)}</span>
                          )}
                          {details && rounding > 0.05 && (
                            <span className="g-sub" title={`${fmtPD(l.requiredPD)} PD at the gain; ${fmtPD(l.adjustedPD)} PD at ${fmt2(a.fte)} FTE`}>
                              incl. +{fmtPD(rounding)} FTE rounding
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
            <div className="g-row g-total" role="row">
              <span className="g-label" role="rowheader"><span className="g-title">Total</span></span>
              <span role="cell" className="g-sub">
                Overall gain <strong>{fmtGain(totals.overallGain)}</strong> · {showBase && <>{t.baselineWeeks} → </>}<strong>{t.aiWeeks} weeks</strong>
              </span>
              <span className="g-effort" role="cell">
                <span className="g-pd">{showBase && <span className="g-was">{int.format(totals.baselinePD)} →</span>} <strong>{fmtPD(totals.adjustedPD)}</strong></span>
                <span className="g-sub">−{fmtPD(totals.pdSaved)} PD saved</span>
              </span>
            </div>
          </div>
        )}
      </div>
      {details && (
        <div className="chart-notes">
          <p className="panel-note">
            {baselineOnly
              ? "The baseline as the timeline gives it: each resource line with its own title, weeks, average FTE and PD."
              : <>Drag a role’s slider to set the gain for all its lines, or a line’s slider for that line alone, from {config.slider.min}x up to the role’s maximum. It changes the AI effort, the timeline and the FTE.</>}
          </p>
          {!baselineOnly && roundingPD > 0.05 && (
            <p className="panel-note staffing-note">
              FTE is staffable: each line works one FTE in {Math.round((config.fteRounding?.step ?? 0) * 100)}% steps, rounded up, and
              only the weeks its effort needs at that FTE, so some bars end before the plan does. This adds{" "}
              <strong>{fmtPD(roundingPD)} PD</strong> in all; the effort, gain and costs include it.
            </p>
          )}
          <p className="footnote">Client-side waiting time (approvals, test cycles) is not modelled.</p>
        </div>
      )}
    </section>
  );
}
