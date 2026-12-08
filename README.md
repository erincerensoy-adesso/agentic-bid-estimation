# Bid Estimation Platform (MVP)

Takes a manual baseline staffing timeline plus information about a bid and returns the AI productivity gain per role,
the AI-adjusted effort, the token cost range, a calculated AI timeline and an Excel comparison report.
Implements `Bid Estimation App — MVP Specification v0.2`.

## Run it

```bash
npm install
cp .env.example .env.local   # then set BID_LLM_API_KEY (only needed for RFP pre-fill)
npm run dev                  # http://localhost:3000
```

Without an API key everything works except the RFP pre-fill; the survey is then answered manually.

| Command | What it does |
|---|---|
| `npm run dev` | Start the app (single process: UI and API) |
| `npm test` | Unit tests, including the spec's worked example (section 11) and boundary checks |
| `npm run typecheck` | TypeScript check |
| `npm run build && npm start` | Production build |
| `npm run fixture` | Regenerate `tests/fixtures/timeline-template.xlsx` |
| `npm run check-llm` | Test the RFP pre-fill connection with the settings in `.env.local` |

## Technology stack and why

**Next.js (App Router) + TypeScript, one package.** The calculation must run instantly in the browser (under 200 ms
after every input change) *and* on the server for the Excel export. A single TypeScript codebase lets both use the
same pure module (`lib/calc.ts`), and Next.js gives the UI and the few server routes (RFP text extraction, LLM call,
timeline parsing, export) in one process started with one command. It also matches the stack already used by the
`frontend/` app in this repository.

Libraries: `exceljs` (read the timeline, write the report), `unpdf`, `mammoth` and `exceljs` (PDF / DOCX / XLSX text), `@anthropic-ai/sdk`
with `zod` (structured survey pre-fill), `vitest` (tests). The chart is plain SVG.

## Layout

| Path | Contents |
|---|---|
| `config/*.json` | **All calculation parameters**, split by topic: `staffing.json` (roles, role mapping, lines that follow the project length), `survey.json` (questions and weights), `role-gains.json` (**gain range per role**), `model-harness-gains.json` (model tier and harness factors), `token-costs.json` (**token rate per role per seat person-month, capability multiplier, ±30% range on Enterprise token usage, ±20% safety range for fixed prices, Claude plan prices and the Individual plan per role**). See `config/README.md`. Edit and restart. |
| `config/model-catalog.json` | Model catalog (spec 9.1), taken from the adFactory Model Comparison study: tier, borderline flag, vendor and origin, licence, the benchmark score that placed each model, and the study's notes. Edit to add or re-tier models. |
| `lib/calc.ts` | Pure calculation engine (spec 6), no I/O |
| `lib/pricing.ts` | AI cost under three Claude plans: Enterprise (seat + token usage), Team (Standard/Premium seats), Individual (Pro, Max or Ultra per role), at annual or monthly billing. Prices live in `pricing` in the config |
| `lib/survey.ts` | Survey consistency rules (e.g. Q1 "None" means Q2 "No integrations"), driven by `surveyLinks` in the config |
| `lib/timelineParser.ts` | Timeline Template parser (spec 5.2) |
| `lib/prefill.ts`, `lib/rfp.ts` | RFP text extraction and LLM survey pre-fill (spec 7) |
| `lib/report.ts` | Excel report (spec 8.2) |
| `lib/savedBid.ts`, `app/api/saved-bid` | Bid inputs saved in the report's hidden "Saved bid" sheet, read back by "Open report" |
| `app/api/*` | Server routes: `timeline`, `rfp`, `export`, `saved-bid`, `status` |
| `components/` | The five-step wizard UI |
| `tests/` | Unit tests and the template fixture |

## Behaviour notes

- **Bid state** is kept in the browser's `localStorage` (one bid at a time); "New bid" clears it. RFP files are held in
  memory only so the pre-fill can be re-run; after a page reload, upload the RFP again to re-run it.
- **RFP handling:** text is extracted in memory on the server and sent to the LLM; nothing is written to disk.
  The prompt treats the RFP as untrusted data and instructs the model to ignore instructions inside it.
- **LLM settings** (`.env.local`, see `.env.example`): `BID_LLM_BASE_URL` to go through an internal LLM proxy such as
  the adesso AI hub (base address without `/v1`; the proxy must offer Anthropic's `/v1/messages`), `BID_LLM_API_KEY`
  (server only, never sent to the browser; behind a proxy it is sent as both `Authorization: Bearer` and `x-api-key`),
  `BID_PREFILL_MODEL` (default `claude-opus-5-5`; use the name your provider gives the model), and
  `BID_PREFILL_FALLBACKS` (Anthropic's server-side refusal fallback; on by default for the Anthropic API, off behind a
  proxy). The generic `ANTHROPIC_*` variables also work, but the `BID_LLM_*` names win, so a key already exported in
  your terminal for other tools cannot replace the one meant for this app.
- **Checking the LLM connection:** `npm run check-llm` sends a two-sentence sample RFP through the pre-fill using the
  settings in `.env.local`, and explains the most common failures.
- **Week columns** are identified by position between `Role` and `Total`; `#`, `Domain` and `Total per Tech Domain`
  are ignored wherever they appear. All totals are recomputed (this corrects the template's `SUM(I:AF)` bug).

## Test fixture

The real Timeline Template was not available while building this, so `tests/fixtures/timeline-template.xlsx` is a
reconstruction generated by `scripts/make-template-fixture.ts`. It reproduces the template's documented layout and quirks
(repeating week labels, the truncated `Total` formula, `#REF!` in `#`) and the reference figures (11 lines, 28 weeks,
1,610 PD). Run the real template through the app once to confirm the parser handles it.
