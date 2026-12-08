# Household profile

Issue #130 (CWC-T-21). Code: `src/lib/planning/profile/`. Status: application
code; no engine behaviour change, no golden value or VERIFIED flag changed.

## 1. The model

`HouseholdProfile` (`profile/types.ts`) is the application's own model of a
household. It is not a second engine input model: the engine still runs only on
`PlanInputs`, produced from a `PlanDraft` by `normalizeDraft`. The profile
reaches the engine only through `profileToDraft(profile)`, which returns
`{ draft: PlanDraft; issues: MappingIssue[] }`. Any interface reads and writes
the profile through its own adapter (a later task).

- **Versioned.** `schemaVersion: 1`. `parseProfile` refuses any other value
  (`UNRECOGNIZED_SCHEMA_VERSION`) and never reinterprets it. A later version
  adds a forward step to `PROFILE_MIGRATIONS`, keyed by the version it migrates
  from; steps run in order up to the current version.
- **Facts.** Every factual field is `Fact<T>`: `{ status: "known" | "estimated";
  value }` or `{ status: "unknown" }` with no value. Unknown is never zero,
  never "none" and never a default.
- **Collections.** Accounts, debts, real property, planned expenses, other
  income and windfalls are `AnsweredList`s (`has_some`, `has_none`,
  `not_answered`). Employment and pensions are answered per person
  (`PerPersonList.answerByPerson`). An answer that contradicts its items is a
  `COLLECTION_ANSWER_INCONSISTENT` issue.
- **One frequency model.** `Frequency` (weekly, biweekly, semimonthly, monthly,
  quarterly, semiannual, annual, one_time, irregular) and one `annualize()`
  (`profile/frequency.ts`): ×52, ×26, ×24, ×12, ×4, ×2, ×1. One-time and
  irregular amounts are refused, never annualized. Amounts are stored as entered
  (`EnteredAmount`).
- **Room belongs to the person.** `ProfilePerson.room` holds RRSP contribution
  room, RRSP deduction limit, undeducted contributions, pension adjustment, TFSA
  room and FHSA room, each a `RoomEntry { amount: Fact<number>; asOf:
  Fact<string> }`. No account type has a room field.
- **Structured employment.** `EmploymentRecord`: kind (employee,
  self_employed, incorporated_owner), gross pay with its frequency, start,
  expected end, pensionable and insurable (each may be unknown). Only employee
  records reach the engine's `employ`, as the sum of their annualized pay.
- **Structured pensions.** `DefinedBenefitPlan` (statement pension and age,
  indexation, bridge with end age, source class and affirmation, survivor form,
  jurisdiction) and `CapitalAccumulationPlan` (defined contribution, group RRSP,
  DPSP: employee and employer contributions as an amount or a percent of pay with
  a frequency, a structured matching formula of match rate, cap and vesting, and
  a jurisdiction where one applies). A pension jurisdiction is never defaulted
  and never inferred from the province of residence.
- **Priorities.** `PlanPriorities` is the household's own ordered list drawn from
  retirement_age, lifestyle, financial_security, liquidity and legacy. It may be
  empty and no default order exists. Carried only.
- **Planning assumptions** (`planning`) are program-wide modelling choices
  (tax year, horizon, inflation, returns, survivor share, withdrawal strategy,
  statutory overrides), not household facts. They map to the engine as given.
  Account and property `model` blocks are the same kind of choice.

## 2. Person IDs and engine slots

Each person has an immutable generated `id` (`person_<uuid>` for plans
converted by `draftToProfile`) that encodes no position, name or role. Every
reference to a person (owner, annuitant, contributor, earner, pension member,
recipient, timing) uses the `id`.

The **only** mapping from IDs to the engine's slots is `engineSlots()` in
`profile/slots.ts`:

- slot **A** is `profile.primaryPersonId`;
- slot **B** is the one other adult when there are exactly two;
- the order of `people` and all names are ignored, so reordering, renaming or
  adding a spouse changes no reference and does not move slot A;
- more than two adults is `SLOT_MORE_THAN_TWO_ADULTS`; no one is merged and no
  third adult is mapped. Records owned by an unmapped adult are reported
  (`OWNERSHIP_NOT_REPRESENTABLE`) and left out.

## 3. Ownership rules and their sources

`Ownership` is `individual` (one owner), `joint` (owner IDs) or `spousal`
(annuitant and contributor). There is no household owner. A record that breaks
its type's rule is a blocking `MappingIssue` and is left out of the draft; it is
never reassigned to a person. A spousal RRSP maps to the annuitant's RRSP and
reports `SPOUSAL_ATTRIBUTION_NOT_MODELLED`; its contributor is kept.

Sources marked confirmed were read in the federal Income Tax Act on
laws-lois.justice.gc.ca on 2026-12-08 (s.146(1), s.146(8.3), s.146.2(1)-(2),
s.146.3(1), s.146.6(1), s.147(1)). Unconfirmed single-owner rules are still
treated as single-owner. Joint ownership for non-registered accounts, cash, real
property and liabilities follows the owner direction in issue #130; no
registered-plan rule restricts it.

| Type | Rule | Engine type | Status | Source |
| --- | --- | --- | --- | --- |
| RRSP | single | RRSP | confirmed | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1) "annuitant" and "retirement savings plan": the plan is for one individual annuitant. |
| SPOUSAL_RRSP | spousal | RRSP | confirmed | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1) "spousal or common-law partner plan" and s.146(8.3): the annuitant and the contributing spouse are distinct; withdrawals may be attributed to the contributor. |
| RRIF | single | RRIF | confirmed | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.3(1) "annuitant" and "retirement income fund": an arrangement between a carrier and one annuitant. |
| PRRIF | single | PRRIF | **unconfirmed** | A prescribed RRIF is a RRIF (ITA s.146.3(1)) and inherits the single-annuitant rule; the Manitoba prescription itself was not re-read in this change. |
| TFSA | single | TFSA | confirmed | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.2(1) "holder" and "qualifying arrangement" (entered into with one individual) and s.146.2(2)(a)-(c) (exclusive benefit of the holder; only the holder contributes). |
| FHSA | single | — | confirmed | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.6(1) "holder" and "qualifying arrangement" (entered into with a qualifying individual). |
| LIRA | single | LIRA | **unconfirmed** | Locked-in money belongs to the former plan member under the governing pension standards legislation; the provincial and federal texts were not re-read in this change. |
| LIF | single | LIF | **unconfirmed** | A LIF is a RRIF (ITA s.146.3(1), one annuitant) with locked-in terms under pension standards legislation; the locked-in texts were not re-read in this change. |
| DC_PENSION | single | DCPP | **unconfirmed** | A defined-contribution account is the individual member's account under the governing pension standards legislation; not re-read in this change. |
| GROUP_RRSP | single | RRSP | **unconfirmed** | A group RRSP is administered as individual RRSPs (ITA s.146(1), one annuitant each); no separate statutory text for group plans was consulted. |
| DPSP | single | — | **unconfirmed** | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.147(1) "deferred profit sharing plan" (a plan for employees who are beneficiaries); s.147(1) has no "beneficiary" definition, so the individual-owner rule is not fully confirmed. |
| RESP | joint_allowed | — | **unconfirmed** | An RESP may have joint subscribers who are spouses (ITA s.146.1(1) "subscriber"); not re-read in this change. |
| RDSP | single | — | **unconfirmed** | An RDSP has one beneficiary (ITA s.146.4(1)); not re-read in this change. |
| CORPORATE | joint_allowed | — | **unconfirmed** | Owned through shares of a corporation; outside personal-account tax law. |
| NON_REGISTERED | joint_allowed | NONREG | confirmed | No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130). Income attribution between spouses is not modelled. |
| CASH | joint_allowed | NONREG | confirmed | No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130). |

Debts, real property and other income allow joint ownership. The engine's
liability and hard-asset models have no owner, so their ownership is carried.

## 4. Unknowns and missing engine inputs

`profileToDraft` never writes zero for an unknown:

- a person-level value the draft can hold as `null` (date of birth, retirement
  age, death age, CPP/OAS amount and age, DB pension and bridge, employment,
  room, spending, province) is left `null` with a blocking
  `REQUIRED_VALUE_UNKNOWN`, `COLLECTION_NOT_ANSWERED` or
  `FREQUENCY_NOT_ANNUALIZABLE` issue (room unknowns are already `null` =
  unknown in the engine and raise no issue);
- a record that needs an unknown value (account balance, non-registered cost
  base, pension jurisdiction, contribution or withdrawal amount or age, debt,
  property, expense, other income or windfall field) is left out of the draft and
  a blocking issue names the field;
- an unknown relationship is `RELATIONSHIP_UNKNOWN` (blocking). The draft's
  required `planType` then carries `single` for one adult (definitional) or
  `partners` (no spousal treatment) as a placeholder; a draft with any blocking
  issue must not be presented as a complete plan (`mappingIsComplete`).

Two engine placeholders are documented here rather than invented silently:

- `ENGINE_JURISDICTION_PLACEHOLDER` ("ON") fills the engine's `juris` field only
  for types with no pension jurisdiction (TFSA, RRSP, RRIF, non-registered,
  cash), where the engine never reads it. Legacy values are carried verbatim in
  `model.engineJurisdictionPlaceholder`. Locked-in and pension types use only
  `pensionJurisdiction`.
- a registered account's unknown cost base becomes engine `acb: 0` with a
  non-blocking `UNMAPPED_ELEMENT` issue; the engine uses `acb` for tax only on
  non-registered accounts.

## 5. Legacy plans: `draftToProfile`

`draftToProfile(draft)` converts a plan saved before this change. It generates
person IDs once (`ensureProfile` reuses a stored profile), makes draft person
`A` the primary person, marks every present value `estimated` and every `null`
`unknown` (nothing is `known`), and converts sentinels: `retAge 999` →
retired or not working, `deathAge 0` → no survivor scenario, `employ 0` →
employment has none, an empty pension and bridge → pensions has none. An empty
legacy list becomes `not_answered`, since a legacy plan cannot say "none". A
legacy registered account saved as joint keeps its joint ownership and raises
`LEGACY_REGISTERED_ACCOUNT_JOINT`. An age attached to a zero pension or bridge
is reported (`LEGACY_VALUE_NOT_CARRIED`) because it has no meaning. Rows without
an id receive one (ids are UI keys only).

For every fixture plan, `normalizeDraft(profileToDraft(draftToProfile(d)).draft)`
equals `normalizeDraft(d)` (tested).

## 6. Persistence and server boundary

The profile is saved as the optional `profile` object inside the existing
`draft` JSON of a saved plan. No database migration. `normalizeDraft` never
reads it, so engine inputs and projections are byte-identical with and without
it (tested on every fixture). Code that changes the draft (for example
promoting a scenario) does not yet update a stored profile; the interface
adapter task must keep the two consistent.

The engine runs on the server. `profileViewFn` in `plans.functions.ts` is
read-only: it imports `profile/serverView.ts` dynamically and returns the
capability label, outlook, projection rows and profile mapping issues. Every
other profile module imports engine types only (tested).

## 7. Capability and views

`capabilityFor(componentStatuses)` returns `unavailable` (no result),
`unsupported` (an engaged UNSUPPORTED component), `approximate` (an engaged
APPROXIMATE component) or `verified`. A result with any engaged non-VERIFIED
component is never `verified`.

`outlookView(run)` reads a `ScenarioRun`: funded (no shortfall years), first
shortfall age, sustainable spending against the target, validity, reasons,
disclosures and the advice gate. `projectionRowsView(result)` reads
`PlanResult.rows`: ages by slot, income by source, withdrawals and balances by
class, taxes, after-tax income, spending, surplus (`surplusSwept`), shortfall
and net worth. Per-year estate is omitted with a reason: the engine computes an
after-tax estate only for the final year.

## 8. Element-by-element table

`PROFILE_ELEMENTS` in `profile/elements.ts`. A test checks that every row below
matches it.

| Element | Disposition | Engine input or reason |
| --- | --- | --- |
| `schemaVersion` | carried | Persistence version; parseProfile refuses unknown versions. |
| `primaryPersonId` | mapped | Selects engine slot A (people[0]). |
| `people[].id` | mapped | Engine slot via engineSlots(); never positional. |
| `people[].firstName` | mapped | people[].firstName |
| `people[].lastName` | mapped | people[].lastName |
| `people[].dateOfBirth` | mapped | people[].dob |
| `people[].ageAtEntry` | mapped | people[].curAge (legacy fallback) |
| `people[].gender` | mapped | people[].gender |
| `people[].retirement` | mapped | people[].retAge (retired or not working = 999) |
| `people[].survivorScenario` | mapped | people[].deathAge (not modelled = 0) |
| `people[].cpp` | mapped | people[].cpp {amt (annualized), age} |
| `people[].oas` | mapped | people[].oas {amt (annualized), age} |
| `people[].room.rrspContributionRoom` | mapped | people[].rrspRoom |
| `people[].room.rrspDeductionLimit` | mapped | people[].rrspDeductionLimitOpen |
| `people[].room.rrspUndeductedContributions` | mapped | people[].rrspUndeductedContributions |
| `people[].room.pensionAdjustment` | mapped | people[].pensionAdjustment |
| `people[].room.tfsa` | mapped | people[].tfsaRoom |
| `people[].room.*.asOf` | carried | The engine treats room as current at the plan start. |
| `people[].room.fhsa` | unmapped | The engine has no FHSA model. |
| `relationship` | mapped | planType |
| `provinceOfResidence` | mapped | tax.provinceKey |
| `spending.retirementTarget` | mapped | spendNeed (annualized) |
| `spending.current` | mapped | currentSpend (annualized) |
| `priorities` | carried | The engine does not use plan priorities. |
| `planning` | mapped | taxYear, endAge, inflation, eqRet, fiRet, survivorPct, strategy, tax overrides |
| `employment.answerByPerson` | mapped | has none = employ 0; not answered = employ missing |
| `employment[].kind.employee` | mapped | people[].employ (sum of annualized gross pay) |
| `employment[].kind.self_employed` | unmapped | Self-employment income has no engine model. |
| `employment[].kind.incorporated_owner` | unmapped | Corporate income has no engine model. |
| `employment[].start` | carried | The engine pays employment until the retirement age. |
| `employment[].expectedEnd` | carried | The engine pays employment until the retirement age. |
| `employment[].pensionable` | carried | Payroll premiums are not modelled by the engine today. |
| `employment[].insurable` | carried | Payroll premiums are not modelled by the engine today. |
| `employment[].employerName` | carried | Descriptive. |
| `pensions.answerByPerson` | mapped | has none = pen 0; not answered = pen missing |
| `pensions[].defined_benefit.pension` | mapped | people[].pen.amt (annualized) |
| `pensions[].defined_benefit.atAge` | mapped | people[].pen.age |
| `pensions[].defined_benefit.bridge` | mapped | people[].bridge {amt, end, sourceClass, eligibleAffirmed} |
| `pensions[].defined_benefit.indexation` | carried | The engine applies plan-wide assumptions. |
| `pensions[].defined_benefit.survivorForm` | carried | The engine uses the plan-wide survivor share (planning.survivorPensionShare). |
| `pensions[].defined_benefit.jurisdiction` | carried | No engine rule reads a DB plan's jurisdiction. |
| `pensions[].defined_contribution` | carried | Plan formula carried; the linked account (DC_PENSION) is mapped. |
| `pensions[].group_rrsp` | carried | Plan formula carried; the linked account (GROUP_RRSP) is mapped. |
| `pensions[].dpsp` | unmapped | The engine has no DPSP model. |
| `pensions[].matching` | unmapped | Employer matching has no engine model. |
| `accounts.answer` | mapped | Collection answer; not answered is a blocking issue. |
| `accounts.type.RRSP` | mapped | accounts[].type = RRSP |
| `accounts.type.SPOUSAL_RRSP` | mapped | accounts[].type = RRSP |
| `accounts.type.RRIF` | mapped | accounts[].type = RRIF |
| `accounts.type.PRRIF` | mapped | accounts[].type = PRRIF |
| `accounts.type.TFSA` | mapped | accounts[].type = TFSA |
| `accounts.type.FHSA` | unmapped | The engine has no FHSA model. |
| `accounts.type.LIRA` | mapped | accounts[].type = LIRA |
| `accounts.type.LIF` | mapped | accounts[].type = LIF |
| `accounts.type.DC_PENSION` | mapped | accounts[].type = DCPP |
| `accounts.type.GROUP_RRSP` | mapped | accounts[].type = RRSP |
| `accounts.type.DPSP` | unmapped | The engine has no DPSP model. |
| `accounts.type.RESP` | unmapped | The engine has no RESP model. |
| `accounts.type.RDSP` | unmapped | The engine has no RDSP model. |
| `accounts.type.CORPORATE` | unmapped | Corporate investments belong to a corporation, not a person; the engine has no corporate model. |
| `accounts.type.NON_REGISTERED` | mapped | accounts[].type = NONREG |
| `accounts.type.CASH` | mapped | accounts[].type = NONREG |
| `accounts[].ownership` | mapped | accounts[].owner (A, B or JOINT) |
| `accounts[].ownership.spousal.contributorId` | carried | Attribution (ITA s.146(8.3)) is not modelled. |
| `accounts[].balance` | mapped | accounts[].bal |
| `accounts[].costBase` | mapped | accounts[].acb |
| `accounts[].pensionJurisdiction` | mapped | accounts[].juris for locked-in and pension types |
| `accounts[].contributions` | mapped | accounts[].contrib (annualized), contribEnd |
| `accounts[].contributions.fromAge` | unmapped | The engine has no contribution start age. |
| `accounts[].scheduledWithdrawals` | mapped | accounts[].wd (annualized), wdStart, wdEnd |
| `accounts[].model` | mapped | accounts[].eq, mix, retOverride, yields, conv, unlock, juris placeholder |
| `debts.answer` | mapped | Collection answer; not answered is a blocking issue. |
| `debts[].balance` | mapped | liabilities[].bal |
| `debts[].rate` | mapped | liabilities[].rate |
| `debts[].payment` | mapped | liabilities[].pay (annualized) |
| `debts[].amortYears` | mapped | liabilities[].amortYears |
| `debts[].ownership` | carried | The engine's liability model has no owner. |
| `realProperty[].value` | mapped | hardAssets[].val |
| `realProperty[].costBase` | mapped | hardAssets[].acb |
| `realProperty[].gainTaxable` | mapped | hardAssets[].taxable |
| `realProperty[].model` | mapped | hardAssets[].apr, sale, buyAge, buyCost, dsAge, dsPct, sellCost |
| `realProperty[].ownership` | carried | The engine's hard-asset model has no owner. |
| `plannedExpenses[].one_time` | mapped | expenses[] {age on the primary timeline, amt} |
| `plannedExpenses[].recurring` | unmapped | The engine models planned expenses only as one-time amounts. |
| `otherIncome[]` | mapped | otherIncome[] {amt (annualized), owner, start, end, taxable, indexed} |
| `windfalls[]` | mapped | lumpSums[] {age, amt, dest, owner, taxable} |
