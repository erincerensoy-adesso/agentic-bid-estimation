## ADDED Requirements

### Requirement: Baseline timeline parsing
The system SHALL parse the first worksheet of a Timeline Template workbook, treat every column between `Role` and
`Total` as a week column by position, end the table at the first empty `Title`, and compute baseline PD per line as the
sum over weeks of FTE times that week's working days.

#### Scenario: Reference template
- **WHEN** the supplied template is uploaded
- **THEN** 11 resource lines, 28 weeks and 1,610 PD are reported, regardless of the template's own Total formulas

#### Scenario: Invalid FTE
- **WHEN** a week cell holds a non-numeric or negative value
- **THEN** the upload is rejected with the row and cell named

### Requirement: Role mapping and person capability
The system SHALL propose one of seven canonical roles from each line's Title using the configured keyword order and
SHALL require the operator to set a role and a person capability (AI Native or AI Adaptive) on every line.

#### Scenario: Whole-word BA
- **WHEN** a Title is "Database Specialist"
- **THEN** it is not mapped to RE

### Requirement: Gain calculation
The system SHALL compute per-role complexity as the weighted average of the answers' level scores (Simplest 0,
Moderate 0.5, Complex 0.75, Most complex 1, set in `config/survey.json`) and, for each role, a geometric gain potential
from that role's configured maximum gain (complexity 0) to its minimum potential (complexity 1). Per-line enablement
comes from the best allowed model tier, best allowed harness and person capability, and the per-line gain is
`floor(role) + (Potential − floor(role)) × E`; role gain is baseline PD over adjusted PD. Roles that mostly work with
people have narrow, low ranges (Delivery Manager 1.2x–1.6x) and Agentic Full Stack Engineer the widest (2x–10x). Every role's minimum gain
(floor), used when only weak models are allowed, is 1.2x. The person factor is 1.0 for AI Native and 0.5 for AI Adaptive.

#### Scenario: Worked example with the spec's uniform range
- **WHEN** the spec section 11 inputs are entered, every role uses floor 1.5x, 10x at complexity 0 and 2x at complexity 1,
  levels score level / 3 and AI Adaptive's person factor is 0.6
- **THEN** total adjusted PD is 331.2, overall gain 4.86x, and the AI timeline is 8 weeks

#### Scenario: Moderate counts as halfway
- **WHEN** every survey answer is Moderate
- **THEN** every role's complexity is 0.5 and its potential is the geometric midpoint of its range (Agentic Full Stack Engineer 4.47x)

#### Scenario: People-facing roles stay low
- **WHEN** a bid has complexity around 0.6 for every role with full enablement
- **THEN** Delivery Manager's gain is between 1.2x and 1.5x, RE's is above Delivery Manager's, and Agentic Full Stack Engineer's is the highest

#### Scenario: No capable model
- **WHEN** no allowed model reaches the AI Assisted tier
- **THEN** every role is held at its minimum gain of 1.2x and a blocking warning is shown

### Requirement: Manual override
The system SHALL offer one slider per role from 1.0x to 10x in 0.1 steps, set to the computed gain, whose value replaces
the gain of every line of that role, with a Reset control.

#### Scenario: Overriding a gain
- **WHEN** a role's gain is overridden
- **THEN** that role's AI effort and the AI timeline change, and the seats (and so every plan's cost) follow the new
  timeline; there is no separate AI token usage factor

#### Scenario: Override drives the AI timeline
- **WHEN** the Agentic Full Stack Engineer slider is set below the lowest computed line gain
- **THEN** the AI timeline duration is recomputed from that override

### Requirement: RFP survey pre-fill
The system SHALL extract RFP text on the server from PDF, DOCX, PPTX and XLSX files (an XLSX as every non-empty row of
each visible sheet, marked by sheet and row so answers can cite them; a PPTX as each slide's text and speaker notes,
marked by slide) and ask an Opus-level model, configured by environment, to answer each
survey question from the RFP only, returning a level with confidence, excerpt and location, or not_found, and SHALL
continue manually if the call fails.

#### Scenario: Requirements in a spreadsheet
- **WHEN** the operator uploads the RFP's requirement list as an .xlsx
- **THEN** its visible sheets are read row by row, and a suggestion's location names the sheet and row

#### Scenario: Context documents
- **WHEN** the operator adds documents to the Context field (PDF, DOCX, PPTX or XLSX, e.g. a kick-off deck)
- **THEN** they are read in memory with the RFP, passed to the pre-fill as context under their file names, never
  stored, and an old PPT or DOC file is refused with a hint to save it as PPTX or DOCX

#### Scenario: Pre-fill unavailable
- **WHEN** no API key is configured or the call fails
- **THEN** the survey stays empty with a notice and the flow continues

### Requirement: AI overhead
Every computed line gain SHALL be divided by 1 + `aiOverhead` (config/role-gains.json, 0.3 by default) for reviewing AI
output, rework, integration and coordination, and SHALL never fall below 1x. Manual gain overrides SHALL be taken as set.

#### Scenario: Overhead on a computed gain
- **WHEN** a line's gain before overhead is 4.51x and the overhead is 30%
- **THEN** its gain is 4.51 ÷ 1.3 = 3.47x, and a 202.5 PD line needs 58.4 AI PD

### Requirement: Effort and timeline chart
The Summary SHALL show one effort and timeline chart with legend toggles: Baseline, AI plan and Details. With only
Baseline on, it SHALL show the traditional staffing: each resource line under its own title with its baseline weeks,
average FTE and PD. With AI plan on, it SHALL group the lines by the agentic roles of Staffing & Skills, with the AI plan
bars, FTE and PD, and the baseline bars and PD when Baseline is on too. Details SHALL show complexity, computed gains,
domain, capability and slider limits. A role's slider SHALL set the gain for all its lines; where a role has more than
one delivery line, each line SHALL have its own slider, whose override wins over the role's, and the role SHALL show its
lines' effort-weighted gain.

#### Scenario: Two lines of one role
- **WHEN** Lead Engineer and Senior Backend Developer are both Agentic Full Stack Engineer lines and the operator sets
  the Lead Engineer to 2x
- **THEN** only the Lead Engineer line changes, and moving the role slider afterwards sets both lines again

### Requirement: Staffable FTE
Each line SHALL work one FTE on the AI plan: the FTE it needs, rounded up to a multiple of `fteRounding.step` (0.1) and
at least `fteRounding.min` (0.1), in config/staffing.json. The line SHALL then work only as many weeks as its effort
needs at that FTE, from its first AI week, so its bar can end before the plan does. The line's AI PD SHALL be the
staffed effort (FTE × weeks × working days), within one week at that FTE of what the gain requires; the rounding is
counted in the effort, gain and costs, and the Summary SHALL say how many PD it adds. The AI duration SHALL be set from
the effort the gains require. A role's gain slider SHALL run from the slider minimum to the role's maxGain, and an
override outside it SHALL be clamped.

#### Scenario: One FTE per line
- **WHEN** a line needs 0.45 FTE on average over 13 AI weeks
- **THEN** it works 0.5 FTE for 12 weeks, not a range of 0.4–0.5

### Requirement: Lines that follow the project length
Level-of-effort lines SHALL follow the project length instead of setting it. A line follows the project length by the config
rule in `config/staffing.json` (role Delivery Manager, or a title containing "scrum
master", "delivery manager", "project manager" or "program manager"). The AI duration SHALL be set only by the lines
that do not follow the project length (delivery lines), by the rule in `aiDurationRule` (config/staffing.json):
effortWeighted (default) uses the delivery lines' effort-weighted gain (their baseline PD ÷ AI PD); slowestLine uses the
slowest delivery line's gain. The calendar shrinks less than the effort: the baseline weeks are divided by that gain ^
`calendarElasticity` (0.75 by default), since handovers, approvals and dependencies take calendar time. Each line keeps its place in the plan, and a
delivery line slower than that gain gets more people in its window instead of stretching the plan. A line that follows it SHALL keep its baseline staffing for its span on the AI
plan (AI PD = baseline PD × AI span ÷ baseline span); gain overrides do not apply to it.

#### Scenario: Delivery Manager no longer sets the duration
- **WHEN** the rule is slowestLine, the Delivery Manager has the lowest gain (1.31x) and the slowest delivery line is at
  1.69x on an 82-week plan
- **THEN** the AI plan is 49 weeks, and the Delivery Manager is staffed as in the baseline for those 49 weeks

#### Scenario: A small slow line does not stretch the plan
- **WHEN** the rule is effortWeighted and a UX-UI line with 10 of 307.5 delivery PD, over 4 weeks of a 27-week plan, is
  set to 1.40x while the delivery lines need 96.7 AI PD in all
- **THEN** with a calendar elasticity of 1 the AI plan is 27 ÷ (307.5 ÷ 96.7) = 8.5, so 9 weeks, not 27 ÷ 1.40 = 20, and
  UX-UI gets more people in its window

#### Scenario: Decided by the config only
- **WHEN** a bid saved by an earlier version holds a per-line "Follows project length" choice
- **THEN** the choice is ignored and the config rule decides

### Requirement: Question effect on roles
Each Domain Complexity section SHALL have a "Show effect on roles" switch, off by default. When on, every question in
the section SHALL show, per role, the question's weight and share of the role's complexity, and the role's gain
potential under each of the four answers with the other answers held as they are, marking the chosen answer.

#### Scenario: Comparing answers
- **WHEN** the operator turns on the switch for a section
- **THEN** each question in it shows how much each role's gain potential would change from the simplest to the most
  complex answer

### Requirement: Bid context
Bid Context & RFP SHALL offer an optional free-text Context field (at most 20,000 characters) for what the team knows beyond
the RFP. The context SHALL be kept in the browser, sent to the pre-fill with the RFP as untrusted data (either source
alone is enough), cited with the location "Context" when it supports an answer, and written to the Inputs sheet of the
Excel report.

The pre-fill SHALL run only when the operator selects Suggest answers; uploading or removing files and editing the
context SHALL NOT start it.

#### Scenario: Files uploaded
- **WHEN** the operator uploads RFP files
- **THEN** nothing is sent to the LLM until they select Suggest answers

#### Scenario: Sources changed after a pre-fill
- **WHEN** the operator changes the files or the context after a pre-fill finished
- **THEN** the system offers Re-run with changes and does not re-run it on its own

### Requirement: Excel report
The system SHALL export an .xlsx named `<bid-name>-bid-estimation-report-<YYYY-MM-DD>.xlsx` with Summary, Role Comparison,
Resource Lines, AI Timeline, Token Cost, Inputs and Parameters sheets, writing numbers as numbers.

#### Scenario: Overrides in the report
- **WHEN** a role gain is overridden
- **THEN** the Role Comparison sheet marks it and keeps the computed gain alongside

### Requirement: Open a saved report
The report SHALL carry the bid's inputs in a hidden "Saved bid" sheet, and the app SHALL offer "Open report" in the
header to upload such a report and restore the bid: names, context, RFP file names, staffing lines, roles,
capabilities, dropped lines, models, harnesses, survey answers, overrides, plan and billing. Results are recalculated
with the configuration in effect when the report is opened. RFP files are not stored, so only their names return.

#### Scenario: Carry on with a bid later
- **WHEN** the operator downloads the report, works on another bid, then opens the downloaded report
- **THEN** the bid is restored after a confirmation that the current bid will be replaced, and Results shows the same figures

#### Scenario: Not one of the app's reports
- **WHEN** the operator opens an .xlsx without a saved bid
- **THEN** the app says so and keeps the current bid

### Requirement: Survey clarity and consistency
The survey SHALL label answers on a plain-language scale (Simplest, Moderate, Complex, Most complex) instead of raw
scores, show a one-line explanation per question, and keep linked questions consistent: Q2 is "No integrations"
exactly when Q1 is "None".

#### Scenario: No integration points
- **WHEN** the operator answers Q1 "None"
- **THEN** Q2 is set to "No integrations" and its other answers are unavailable, with the reason shown

#### Scenario: Integration points exist
- **WHEN** Q1 is above "None"
- **THEN** Q2 "No integrations" is unavailable, and a previous "No integrations" answer is cleared for the operator to choose again

#### Scenario: Contradictory pre-fill
- **WHEN** the RFP pre-fill suggests Q1 above "None" and Q2 "No integrations"
- **THEN** Q1 is kept, Q2 is left for the operator, and results stay blocked until the contradiction is resolved

### Requirement: AI cost by Claude plan
The system SHALL show the AI cost under three Claude plans and let the operator choose the one that drives the headline
cost, the role table and the report summary: Enterprise (seat fee plus token usage at one token rate per role), Team
(Standard seat for Delivery Manager and UX-UI, Premium for the other roles) and Individual (one subscription per role
from a lookup table: Pro for Delivery Manager, Ultra for Agentic SDLC Architect and Agentic Full Stack Engineer, Max for the other roles). An "Annual
billing" checkbox SHALL switch Team and Individual between annual and monthly prices for every role at once (default
from `pricing.defaultBilling`, monthly); Enterprise has one seat price. Plan prices, the
token rates and the plan per role live in `config/token-costs.json`.

Enterprise token usage per line SHALL be seat person-months × the role's token rate (one figure in USD per seat
person-month, `tokenRates`) × the multiplier for the line's person capability (`capabilityTokenMultiplier`: AI Native
1, AI Adaptive 1.25) × (1 − AI saving), where the AI saving is the line's human effort saving (1 − AI PD ÷ baseline
PD). That is the estimate; Enterprise is shown as a range of seats plus the token usage ±30%
(`enterpriseTokenMargin`, configurable), seats being a fixed price. Team and
Individual show one fixed figure and, to be safe, a ±20% safety range (`tokenCostMargin`; USD 4,600 shows
USD 3,680 – 5,520).

The cost tables SHALL have one row per staffing line, in the order of Staffing & Skills, labelled by the line's role
(the line title is shown small to tell lines of the same role apart); dropped lines are left out. Seats SHALL
be counted per line: the AI timeline is cut into billing months of `weeksPerMonth` weeks, and in each month a line needs
its highest weekly AI FTE rounded up to whole people. Seat person-months are those monthly numbers summed.

For the chosen plan the system SHALL show one table, per line: the people per billing month, seat person-months, the
price per person-month, for Enterprise the person capability, the token rate per person-month, the token rate per
person-month with the capability multiplier applied, the AI saving, and the token usage, and the total. The
panel keeps no other explanation, notes or lookup tables; prices and rates are in the config and the Excel report.

#### Scenario: Same rows as the staffing
- **WHEN** Staffing & Skills has 7 lines (Delivery Manager, RE, UX-UI, Agentic Full Stack Engineer, Agentic Full Stack Engineer, Agentic Full Stack Engineer, DevOps)
- **THEN** each plan's calculation table has the same 7 rows in the same order

#### Scenario: Team plan
- **WHEN** the operator chooses the Team plan for the worked example (28 seat person-months; 6 Standard, 22 Premium)
- **THEN** the AI cost is USD 2,900 at monthly billing, and USD 2,320 with "Annual billing" ticked

#### Scenario: Role without lines
- **WHEN** the baseline has no Agentic SDLC Architect line
- **THEN** no plan's calculation table shows Agentic SDLC Architect

#### Scenario: Individual plan per role
- **WHEN** the operator chooses Individual for the worked example (Delivery Manager 2, Agentic SDLC Architect and Agentic Full Stack Engineer 12, the other
  roles 14 seat person-months)
- **THEN** the AI cost is exactly USD 3,840 at monthly billing (2 × 20 + 14 × 100 + 12 × 200), and USD 3,834 annual

#### Scenario: Token cost by person capability
- **WHEN** an Agentic Full Stack Engineer line has 5 seat person-months, the role's token rate is USD 1,250 per
  person-month and the line saves 75% of its effort with AI
- **THEN** its token usage is USD 1,563 (range 1,094 – 2,031 at ±30%) if the line is AI Native (× 1), and USD 1,953
  (1,367 – 2,539) if it is AI Adaptive (× 1.25)

#### Scenario: Checking the calculation
- **WHEN** the operator selects a plan
- **THEN** that plan's table is shown below the plan cards

#### Scenario: Report
- **WHEN** the Excel report is downloaded
- **THEN** its AI Cost sheet compares all three plans with a per-line breakdown (people per month, seat person-months,
  price, and seat and total cost as Excel formulas) and the lookup tables, and the Summary names the chosen plan

### Requirement: Privacy and governance by Claude plan
Next to the plan costs the system SHALL show a customer-facing security and data-protection comparison in two parts:
a Summary that builds up like a pricing page (Individual lists what it includes; Team "Everything in Individual,
plus"; Enterprise "Everything in Team, plus"; each then lists what is not included, in short points) and Details (a side-by-side table of the structural split,
retention and governance controls, each cell marked favourable, partly, not favourable or neutral). Pros and cons SHALL
cover security, privacy and governance only, not prices, seat minimums or usage limits. The chosen plan SHALL be
highlighted and the operator SHALL be able to choose a plan from this panel too. The content, its source and its date
live in `config/claude-plan-comparison.json`; the page names the sources and says terms can change.

#### Scenario: Comparing the plans
- **WHEN** the operator opens Results
- **THEN** below the plan costs the Summary (pros and cons of Enterprise, Team and Individual) and the Details table are
  shown, with the chosen plan highlighted, and no pro or con mentions price or seat rules

#### Scenario: Choosing a plan from the comparison
- **WHEN** the operator clicks "Team" in the comparison
- **THEN** Team becomes the chosen plan, as if its plan card had been chosen

#### Scenario: Exporting the comparison to Word
- **WHEN** the operator clicks "Download Word document" in the comparison
- **THEN** a .docx named `<bid-name>-security-data-protection-<YYYY-MM-DD>.docx` downloads with the Summary (each
  plan's covers, best for, includes and not included) and the Details table (landscape, the marks as ✓, ~ and ✕ with
  their shading), the chosen plan marked, and the source, disclaimer and sources

### Requirement: Dropping lines from the agentic process
In Staffing & Skills the operator SHALL be able to drop a single resource line from the agentic process with a
"Drop line" button on that line ("Restore" brings it back); other lines of the same role stay. The Role mix SHALL offer
a shortcut that drops or restores every line of a role at once, and shows a role with some lines dropped as partly
ticked. A dropped line SHALL get no AI effort, no seats and no token cost, SHALL NOT shape the AI timeline and SHALL NOT
need a person capability. Its baseline PD SHALL be left out of the effort comparison and reported separately. Results
and the Excel Summary SHALL name the dropped lines with their roles. A bid saved with dropped roles opens with those
roles' lines dropped.

#### Scenario: Dropping one of several lines of a role
- **WHEN** the operator clicks "Drop line" on one of two Agentic Full Stack Engineer lines
- **THEN** only that line leaves the effort, AI timeline and cost tables; the other Agentic Full Stack Engineer line stays, and Results names
  the dropped line and the baseline PD left out

#### Scenario: Dropping a whole role from the Role mix
- **WHEN** the operator unticks RE in the Role mix
- **THEN** every RE line is dropped, and ticking RE again restores them all

#### Scenario: Dropping a delivery line
- **WHEN** a delivery line is dropped
- **THEN** it no longer counts towards the AI duration, so the AI timeline can change and other lines can need more or
  fewer people per month

#### Scenario: Nothing left
- **WHEN** every line is dropped
- **THEN** results are not available and the operator is asked to keep at least one line

### Requirement: Results in two parts
Results SHALL show the headline figures: effort against the whole baseline (dropped lines count as saved), duration,
the overall gain on the same basis with no per-role range, and the AI cost as three lines (Individual, Team,
Enterprise), each reading "<plan> <estimate> USD Between <low> – <high>" and nothing else. Then two parts: Human effort (Gain per role first, then the effort, inputs,
AI timeline and resource lines) and Token costs (the AI cost by Claude plan and the security comparison).

#### Scenario: Headline with a dropped line
- **WHEN** the baseline is 402 PD, lines worth 68 PD are dropped and the AI plan needs 112 PD
- **THEN** the effort card reads 402 → 112 PD (−290 PD, 72% less) and the overall gain is 3.59x

#### Scenario: Reading the results
- **WHEN** the operator opens Results
- **THEN** "Human effort" starts with Gain per role, and "Token costs" holds the plan costs and the comparison

### Requirement: Compact resource lines table
The Staffing & Skills resource lines table SHALL show per line the title, role, person capability, active weeks,
baseline PD and the "Drop line" button. It SHALL NOT show the weekly staffing chart or a per-line "Follows project
length" switch; which lines follow the project length comes from `followsProject` in `config/staffing.json`.

#### Scenario: Reading the table
- **WHEN** the operator opens Staffing & Skills
- **THEN** each line shows its role, capability, weeks, baseline PD and "Drop line", with no weekly staffing chart
