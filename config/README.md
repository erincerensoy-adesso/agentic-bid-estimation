# Configuration

All calculation parameters, split by topic. Every value is a starting value to calibrate.
Edit a file and restart the app (`npm run dev`). Keys starting with `_comment` are notes and are ignored.

| File | What it holds | Change it when… |
|---|---|---|
| `staffing.json` | The seven roles, title keywords that map a resource line to a role (`roleMapping`), which lines follow the project length (`followsProject`), staffable FTE on the AI plan (`fteRounding`: one FTE per line in 10% steps; the line works only the weeks it needs), what sets the AI duration (`aiDurationRule`: effortWeighted or slowestLine, and `calendarElasticity`: the calendar shrinks by gain^0.75), PD per month and working days per week | A timeline uses titles the app does not recognise, another role should follow the project length, or the AI duration should follow a different rule |
| `survey.json` | The 12 Domain Complexity questions, their answer scale and groups, linked answers (`surveyLinks`), the score of each answer level (`levelScores`: 0, 0.5, 0.75, 1) and the weight of each question per role (`weights`) | You want a question to count more or less for a role, to reword a question, or complexity reads too low or too high overall |
| `role-gains.json` | The gain range per role (`gainRanges`: floor, minPotential, maxGain), the AI Native / AI Adaptive person factors, the AI overhead that every computed gain is divided by (`aiOverhead`, +30% for review, rework and coordination) and the gain slider limits | Results look too optimistic or too cautious, for a role or overall |
| `model-harness-gains.json` | Model tier factor M (`modelTierFactors`) and the harnesses with their factor H | A new harness is allowed, or tier factors are recalibrated |
| `token-costs.json` | Enterprise token rate per role (`tokenRates`, USD per seat person-month), the range around the Enterprise token usage (`enterpriseTokenMargin`, ±30%) and the multiplier per person capability (`capabilityTokenMultiplier`: AI Native 1, AI Adaptive 1.25), the safety range shown around the fixed Team and Individual figures (`tokenCostMargin`, ±20%), Claude plan prices, Team seat type per role, Individual plan per role (`pricing.individual.planByRole`: Pro, Max or Ultra) and the starting billing (`pricing.defaultBilling`; the Annual billing checkbox changes it per bid) | Real token spend is known, Claude prices change, or a role needs a different Individual plan |
| `claude-plan-comparison.json` | Pros and cons per Claude plan and the privacy, retention and governance rows shown next to the plan costs (`mark`: yes, no, partial, info) | Anthropic changes its terms, or the customer asks about another aspect |
| `model-catalog.json` | The models from the adFactory Model Comparison study, with tier and benchmark score | A model is added or re-tiered |

The app merges the first five files into one configuration. `model-catalog.json` and `claude-plan-comparison.json` are loaded on their own. A key may appear in only one file; the app stops with an
error naming both files if it appears twice.

## How the files work together

```
survey answers ──(weights, survey.json)──► complexity per role
complexity ──(gainRanges, role-gains.json)──► gain potential per role
model + harness ──(model-harness-gains.json)──► AI enablement E = M × H × person factor (role-gains.json)
potential + E ──► gain ──► AI-adjusted PD ──► AI timeline (followsProject, aiDurationRule; staffing.json)
AI PD + timeline ──(tokenRates, enterpriseTokenMargin, tokenCostMargin, pricing; token-costs.json)──► AI cost per Claude plan
```
