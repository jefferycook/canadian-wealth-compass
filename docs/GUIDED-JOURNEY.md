# Guided journey

Issue #141 (CWC-T-31). Code: `src/lib/guided/` and the server functions in
`src/lib/plans.functions.ts`. Status: application code. No screen, route or
style; no engine behaviour change; no golden value, VERIFIED flag or file
under `src/lib/planning/` changed. It is built on the household profile of
#130 (`docs/HOUSEHOLD-PROFILE.md`) and uses it only through its public
functions.

## 1. The journey is data

`JOURNEY` (`src/lib/guided/journey.ts`) is an ordered list of stages, each an
ordered list of question ids. `QUESTIONS` binds each question to fields of
`HouseholdProfile`: whether those fields hold an answer, how an answer is
checked, and how it is written. Adding, removing or reordering a stage or a
question is a change to that data and to nothing else; `journeyProblems`
reports a stage that names a missing question or a question asked twice, and a
test reorders two stages and shows state and entry follow.

A per-person question is asked of each adult. A couple's second adult is added
by the relationship answer, with every fact unknown.

## 2. Stages, questions, and what the engine needs

Role, from the mapping of #130:

- **required**: left unanswered or unknown, the mapping reports a blocking
  issue, so there is no projection;
- **helpful**: the engine uses it and runs without it;
- **carried**: kept in the profile; the engine's figures do not use it.

A test checks every row against the mapping: answering a required question
"I don't know" in an otherwise complete profile produces a gap on that
question; a helpful one produces no gap and changes the engine's inputs; a
carried one produces no gap and leaves the engine's inputs unchanged.

| Stage                 | Question                       | Asked of   | Binding                                                                 | Role                                                                                                     | I don't know | None | Estimate      |
| --------------------- | ------------------------------ | ---------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------ | ---- | ------------- |
| Your household        | `household.relationship`       | household  | `relationship (and a second adult for a couple)`                        | required                                                                                                 | yes          | no   |               |
| Your household        | `person.name`                  | each adult | `people[person].firstName, lastName`                                    | carried                                                                                                  | no           | no   |               |
| Your household        | `person.dateOfBirth`           | each adult | `people[person].dateOfBirth`                                            | required                                                                                                 | yes          | no   |               |
| Your household        | `household.province`           | household  | `provinceOfResidence`                                                   | required                                                                                                 | yes          | no   |               |
| Your household        | `household.home`               | household  | `realProperty (answer and items)`                                       | required                                                                                                 | yes          | yes  |               |
| Goals and priorities  | `household.priorities`         | household  | `priorities`                                                            | carried                                                                                                  | yes          | yes  |               |
| Goals and priorities  | `person.retirement`            | each adult | `people[person].retirement`                                             | required                                                                                                 | yes          | no   |               |
| Employment and income | `person.employment`            | each adult | `employment.answerByPerson[person] and employment.items of that person` | required                                                                                                 | yes          | yes  |               |
| Employment and income | `household.otherIncome`        | household  | `otherIncome (answer and items)`                                        | required                                                                                                 | yes          | yes  |               |
| Employment and income | `household.windfalls`          | household  | `windfalls (answer and items)`                                          | required                                                                                                 | yes          | yes  |               |
| Personal accounts     | `household.accounts`           | household  | `accounts (answer and items)`                                           | required                                                                                                 | yes          | yes  |               |
| Personal accounts     | `person.rrspRoom`              | each adult | `people[person].room.rrspContributionRoom`                              | helpful                                                                                                  | yes          | yes  |               |
| Personal accounts     | `person.tfsaRoom`              | each adult | `people[person].room.tfsa`                                              | helpful                                                                                                  | yes          | yes  |               |
| Workplace plans       | `person.workplacePlans`        | each adult | `pensions.answerByPerson[person] and pensions.items of that person`     | required                                                                                                 | yes          | yes  |               |
| Debts                 | `household.debts`              | household  | `debts (answer and items)`                                              | required                                                                                                 | yes          | yes  |               |
| Spending              | `household.currentSpending`    | household  | `spending.current`                                                      | required (while anyone in the household is still to retire; the engine never reads it once everyone has) | yes          | no   |               |
| Spending              | `household.retirementSpending` | household  | `spending.retirementTarget`                                             | required                                                                                                 | yes          | no   |               |
| Spending              | `household.plannedExpenses`    | household  | `plannedExpenses (answer and items)`                                    | required                                                                                                 | yes          | yes  |               |
| Government benefits   | `person.cppEntitlement`        | each adult | `people[person].cpp.entitlementAt65`                                    | required                                                                                                 | yes          | yes  | CPP estimator |
| Government benefits   | `person.cppStartAge`           | each adult | `people[person].cpp.startAge`                                           | required                                                                                                 | yes          | no   |               |
| Government benefits   | `person.oasEntitlement`        | each adult | `people[person].oas.entitlementAt65`                                    | required                                                                                                 | yes          | yes  | OAS estimator |
| Government benefits   | `person.oasStartAge`           | each adult | `people[person].oas.startAge`                                           | required                                                                                                 | yes          | no   |               |
| Protection            | `person.survivorScenario`      | each adult | `people[person].survivorScenario`                                       | helpful                                                                                                  | yes          | yes  |               |

Notes on placement: real property is asked in the household stage (owning a
home, or "none"); the survivor scenario is the protection stage, and for a
household of one adult a modelled death blocks (the engine ignores it, #130).
The rest of `HouseholdProfile` (other room figures, planning assumptions) is
not asked; it keeps what the profile holds.

## 3. Answers

An answer is a value, "I don't know", "none" or, where offered, an estimate.
They are stored as different things:

- Where the profile can say "none" itself, it does: a collection's
  `has_none`, an entitlement or room of a recorded zero, a survivor scenario
  that is not modelled.
- "I don't know" leaves the fields unknown (a collection `not_answered`) and
  is recorded in `draft.guided.marks`, so it stays distinct from a question
  never answered. Priorities' "none" is recorded there too, since an empty
  list cannot tell the three apart.
- An unknown value is never stored as zero. A skipped or unknown amount
  reaches the engine as missing (`null`) with a blocking issue (#130).

Checks before storing (`validate` per question): calendar dates, whole ages
from 0 (or 1) to 120, amounts of zero or more with a known frequency, a rate
written as a fraction, a start before its end (an income's end age of 0 means
"never stops", as in #130), a retirement or survivor age after the person's
current age, a household recorded as single with one adult, and ownership by
the rules of #130 (`checkOwnership` with `ACCOUNT_TYPE_RULES`). After the
answer is applied, the whole profile must load again through the profile's
own loader (`parseProfile`), so an answer cannot leave a profile that would
be refused. Whether the engine can use a well-formed value is not checked
here; that is the mapping's, and shows as a gap.

Estimates: the CPP and OAS entitlement questions may take a value from the
existing estimators (`estimateCppAt65`, `estimateOasAt65` in
`planning/estimates.ts`), stored with status `estimated`. Nothing else is
prefilled. A new plan starts from an empty profile; its plan type "single" is
a default, not an answer, so the relationship starts unknown.

## 4. State, gaps and the entry rule (`src/lib/guided/state.ts`)

- `journeyState(profile, marks)`: for each stage `not_started`,
  `in_progress` or `complete`, with its unanswered questions; the first
  incomplete stage; overall completeness (answered of all questions). "I
  don't know" completes a question. Pure and deterministic.
- `whatIsMissing(profile)`: named gaps from two existing checks and no other.
  Every blocking issue of `profileToDraft` (#130) is a gap, word for word;
  none is downgraded, hidden or described as optional. Every gap of the
  engine's required-input check (`missingRequiredInputs`) on the mapped draft
  is a gap too (it is how "at least one account" reaches the journey). Each
  gap names its stage and, where one question answers it, the question and
  the person. A gap whose path the journey does not recognise is placed on
  the first stage, never dropped.
- `guidedEntry(profile, marks)`: a new or partly answered profile lands on
  its first incomplete stage; when every stage has been gone through but a
  required answer is still missing, on the stage of the first gap; the
  results summary only when nothing required is missing. It never returns a
  dashboard.

## 5. Saving and resuming (`src/lib/guided/store.ts`)

Server functions in `plans.functions.ts`, behind the existing authentication
middleware and the existing plan ownership check:

- `loadGuidedJourney({ planId })`: the profile, the marks, state, entry and
  gaps. Writes nothing. A plan with no stored profile starts from an empty
  profile when it is a new plan nobody has answered, otherwise from the #130
  conversion of its own saved answers (as estimates). A stored profile that
  is refused (malformed, unknown version, out of step) is reported, not
  rebuilt over.
- `saveGuidedAnswer({ planId, questionId, personId, answer })`: one answer,
  saved on its own into the plan's draft. The profile is written only by
  `attachProfile` (#130): while blocking issues remain, the plan's engine
  fields are left exactly as they were; once none remain they become what the
  profile maps to. The marks are stored beside it as `draft.guided`
  (`{ version: 1, marks }`), which the engine never reads (`normalizeDraft`
  builds its inputs field by field, and the #130 fingerprint covers engine
  fields only). Progress is in the saved plan, so it survives reload and
  sign-out. No new table and no migration.

Person ids of a profile that is not stored yet are derived from the plan id,
so the ids a screen receives are the ones it saves with. A partner added by
an answer gets a random id and is stored at once.

## 6. Outlook, from the gated view only

`guidedOutlookFn({ planId })` returns the gated view of #130
(`buildProfileView`) reshaped, and nothing else; it adds no path to a figure.

- View `blocked`: `{ status: "blocked", reason, gaps }` (the blocking issues
  as named gaps), and no figure and no capability label.
- View `ready`, Ontario: `{ status: "ready", capability, outlook, notUsedYet }`
  (the non-blocking issues as "not used yet").
- View `ready`, any other province (Ontario alpha rule):
  `{ status: "not_yet_available", reason: "PROVINCE_NOT_YET_AVAILABLE",
province }`, no figure. Any province can be entered and saved.

## 7. One gate for every screen

Owner decision of 2026-12-09. Every figure a screen shows comes from a server
function in `src/lib/plans.functions.ts`; no engine or tax module runs in the
browser. The gate is placed there once, as `requireProjectable(draft)`:

- a draft with no stored profile passes, exactly as before;
- a draft that carries a profile passes only when `buildProfileView` of that
  same draft is `ready`. The guard is that status and nothing else.

Behind the guard (the guard runs before anything is computed, whether the
draft arrives from the browser or is loaded from storage):

| Function                   | Draft from |
| -------------------------- | ---------- |
| `runProjection`            | browser    |
| `analyzePlan`              | browser    |
| `simulatePlan`             | browser    |
| `runScenarioFn`            | browser    |
| `compareStrategiesFn`      | browser    |
| `simulateScenario`         | browser    |
| `planOpportunities`        | browser    |
| `compareScenarios`         | storage    |
| `previewScenarioPromotion` | storage    |

`promoteScenarioToBaseline` rewrites a plan's engine fields, so for a plan that
carries a profile it refuses (`ProfilePlanPromotionRefusedError`) and writes
nothing.

The gated view itself: `profileViewFn` (#130) and `guidedOutlookFn`.

No figure: `listPlans`, `createPlan`, `getPlan`, `savePlan`, `deletePlan`,
`listScenarios`, `createScenario`, `updateScenario`, `deleteScenario`,
`duplicateScenario`, `loadGuidedJourney`, `saveGuidedAnswer`.

A test reads every server function exported by `plans.functions.ts` and fails
when one is in none of these groups, so a function added later cannot bypass
the gate unnoticed. Plans with no profile get byte-identical results from
every guarded function; a test checks this for each of the twelve fixture
plans.

**How a refusal reaches the caller.** The existing figure functions keep
their return types, which existing screens rely on (`src/components/plan/`,
`src/routes/`, outside this task's permitted files). A refused draft therefore
ends the call with a `ProjectionBlockedError` (`src/lib/guided/gate.ts`)
carrying the view's blocked state (reason, blocking issues, every mapping
issue; no figure), encoded in the error message so it survives the trip to
the browser; `projectionBlockOf(error)` reads it back.

Owner decision of 2026-12-09: the thrown form is accepted as a temporary
alpha implementation. Each of these functions fails closed: a refused draft
produces no figure of any kind. A screen that calls any of them (#135)
presents the blocking reason and the named gaps from
`projectionBlockOf(error)` and shows no figure, including one left over from
an earlier successful call. Returning the blocked state as a value would
change these functions' types and the screens that call them; that remains
for the interface work after the alpha.

**Limit.** A draft sent from the browser is judged as sent: a browser that
strips the profile from a draft gets the legacy result for the remaining
fields, exactly as a plan with no profile. The gate keeps screens honest; it
is not an access control. Closing this limit, so that the server decides from
the saved plan's own profile status and not from the draft a browser sends,
is tracked in #167 and is a condition for consumer-facing deployment (#164).
