# Configuration

All calculation parameters, split by topic. Every value is a starting value to calibrate.
Edit a file and restart the app (`npm run dev`). Keys starting with `_comment` are notes and are ignored.

| File | What it holds | Change it when… |
|---|---|---|
| `staffing.json` | The seven roles, title keywords that map a resource line to a role (`roleMapping`), which lines follow the project length (`followsProject`), PD per month and working days per week | A timeline uses titles the app does not recognise, or another role should follow the project length |
| `survey.json` | The 12 Domain Complexity questions, their answer scale and groups, linked answers (`surveyLinks`) and the weight of each question per role (`weights`) | You want a question to count more or less for a role, or to reword a question |
| `gains.json` | The gain range per role (`gainRanges`: floor, minPotential, maxGain), the AI Native / AI Adaptive person factors and the gain slider limits | Results look too optimistic or too cautious for a role |
| `ai-setup.json` | Model tier factor M (`modelTierFactors`) and the harnesses with their factor H | A new harness is allowed, or tier factors are recalibrated |
| `costs.json` | Token rates per role for Claude Enterprise (`tokenRates`, USD per FTE-month), Claude plan prices and seat types (`pricing`) | Real token spend is known, or Claude prices change |
| `model-catalog.json` | The models from the adFactory Model Comparison study, with tier and benchmark score | A model is added or re-tiered |

The app merges the first five files into one configuration. A key may appear in only one file; the app stops with an
error naming both files if it appears twice.

## How the files work together

```
survey answers ──(weights, survey.json)──► complexity per role
complexity ──(gainRanges, gains.json)──► gain potential per role
model + harness ──(ai-setup.json)──► AI enablement E = M × H × person factor (gains.json)
potential + E ──► gain ──► AI-adjusted PD ──► AI timeline (followsProject, staffing.json)
AI PD + timeline ──(tokenRates, pricing; costs.json)──► AI cost per Claude plan
```
