# Financial-correctness backlog (Phase 0 implementation contract)

Methodology baseline: `docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md` (v1.2 FINAL).

**Freeze in force.** Nothing in this document is implemented during UX Batch 1.
UX work may not change `src/lib/planning/{projection,tax,registered,taxYears}.ts`
behaviour. Work resumes only in the next approved engine batch.

Where current code and the specification disagree, the disagreement is recorded
here and raised before implementation — never resolved silently in code.

---

## B0-1 Manitoba: age-55 and age-65 are separate statutory rights (CORRECTION)

The earlier instruction to remove `full65: true` for Manitoba was **wrong and is
withdrawn**. Manitoba law lets a LIRA/LIF owner **age 65 or older unlock the full
remaining balance**; that right is preserved. The age-55+ provision is a
**separate, once-in-a-lifetime transfer of up to 50% to a prescribed RRIF**.

Current code (`src/lib/planning/registered.ts`) already carries
`MB: { pct: 50, minAge: 55, full65: true }` — the age-65 right is intact in the
rule record. Two real defects remain in `src/lib/planning/projection.ts`:

**Defect 1 — `_split` blocks the later age-65 right.**
The unlocking loop opens with `if (a._split) continue;` (projection.ts:190) and
sets `a._split = true` after any unlock. After a Manitoba age-55 partial unlock
the remaining locked balance can never exercise the age-65 full unlock.

*Required change:* model the two rights as distinct statutory events on the
account, not one generic "unlock already used" flag. Each right is consumed
independently; exercising the 55+ transfer must leave the 65 full-unlock right
available on the remaining locked balance.

**Defect 2 — Manitoba age-55 money lands in the wrong vehicle.**
The loop creates every unlocked portion as an RRSP (projection.ts:~218). The
Manitoba age-55 one-time transfer goes to a **prescribed RRIF**, not an RRSP.

*Required change:* the destination vehicle is a property of the statutory event.
Account type, tax treatment, and mandatory-minimum-withdrawal behaviour must
follow the actual destination (prescribed RRIF: RRIF minimums apply, no maximum).

## B0-2 Jurisdiction fallback must not default to Ontario

`unlockRule(juris)` currently ends with `?? UNLOCK_RULES.ON`
(registered.ts:161), so missing or unsupported pension jurisdictions are silently
governed by Ontario law.

*Required change:* remove the fallback. A missing or unsupported pension
jurisdiction produces an **unsupported / input-validation state** surfaced to the
user — never Ontario law, never a silent default.

## B0-3 Residence province must never stand in for pension jurisdiction

`lifMaxFactor(age, a.juris ?? provinceKey, opts.lifRate)` (projection.ts:418)
substitutes the residence province when the account has no pension jurisdiction.

*Required change:* remove the `a.juris ?? provinceKey` fallback. Residence and
pension jurisdiction are separate inputs (spec §0.9); an account with no pension
jurisdiction is an input-validation state, per B0-2.

## B0-4 Quebec — retain

- Under 55: prescribed LIF maximum and temporary-income rules apply.
- 55+: **no upper withdrawal limit** from January 1, 2025.
- Direct LIF → RRSP/RRIF transfers are **no longer permitted** from January 1, 2025.

## B0-5 Federal — retain

- **RLIF** required for the one-time option (not a plain LIF).
- Age 55+.
- Up to 50%.
- Must be exercised within **60 days** of establishment.
- One-time; **no carry-forward** of any unused percentage.

## B0-6 National coverage (spec §14)

All 13 provinces/territories before launch, with jurisdiction gating and a
per-jurisdiction rule record. Today the province selector resolves to ON, BC, AB
only (CUSTOM excluded); every other key throws. Unverified unlocking rules stay
excluded from scenario surfaces until marked `verified: true`.

---

## Known disagreements to raise before implementation

1. **Unlocking is modelled as one flag, the statute is a set of rights.** The
   engine's single `_split` boolean cannot represent per-right consumption
   (B0-1). This is a data-model change, not a constant change.
2. **The engine has one destination vehicle for unlocked money (RRSP).** The
   spec requires prescribed RRIF, RRSP, and RRIF destinations to be
   distinguishable, each with its own minimum-withdrawal treatment (B0-1).
3. **Silent jurisdiction defaults exist in two places** (B0-2, B0-3). Removing
   them turns plans that currently produce numbers into plans that require an
   answer — an intake/wizard change accompanies the engine change.

## UX1 fixes — scenario-layer gating (2026-08-20)

These are scenario-boundary corrections, not engine methodology changes.

- **Return adjustment units.** The What If control is in percentage points;
  `ProjectionOverride.retDelta` is a decimal fraction. Conversion now happens
  once, in `returnAdjustmentFraction()` in `src/lib/planning/scenario.ts`.
- **Extra saving gated to non-registered.** TFSA and RRSP extra-saving
  scenarios are disabled until the contribution-room ledger lands. The scenario
  layer no longer manufactures accounts and never assigns a default pension
  jurisdiction. Extra saving is offered only where a real NONREG account exists,
  and its owner is taken from that account.
  **Unblocks when:** contribution-room enforcement ([C]/[L]) is implemented.
- **Per-person timing.** `ScenarioPatch` carries `cppAgeByPerson`,
  `oasAgeByPerson` and `retireAgeByPerson`. The old household-wide `cppAge` /
  `oasAge` fields are removed. This is plumbing only — not a CPP/OAS optimizer.
- **Unlocking is informational only.** The generic `unlockAll: 50` scenario is
  removed. VERIFIED status alone is not sufficient authority: Manitoba, Federal,
  Ontario and Quebec differ in destination vehicle, age conditions, percentage
  limits and reusability. Unlocking becomes actionable only per jurisdiction,
  once that jurisdiction's exact mechanism is encoded against the canonical
  specification and tested.

## Batch 0A follow-up — bridge affirmation is not yet user-facing

`BridgeInput.sourceClass` / `BridgeInput.eligibleAffirmed` exist in the data
model and drive pension-income eligibility, but the wizard does not collect
them. Every plan therefore defaults to `eligibleAffirmed = false` (temporary
bridging benefit, not pension-income-credit eligible), which is the conservative
CRA-consistent default. A future UX batch must add:

- a source-class question for any bridge-style benefit (RPP bridge, RPP lifetime,
  RCA, SERP, non-registered supplement, other);
- an explicit affirmation checkbox, enabled only for `RPP_LIFETIME`;
- disclosure text explaining that CRA treats bridging benefits as temporary
  benefits distinct from RPP lifetime retirement benefits, so affirming
  incorrectly overstates the pension income credit and splitting room.

## Later accumulation/intake enhancement — explicit pension-plan membership

**Not Batch 0C. Not scheduled. Do not implement with the 0C instruction.**

Pension-adjustment uncertainty is currently driven by `p.pen.amt > 0 || owns a
DCPP`. That test cannot distinguish a **currently accruing** DB plan member from
someone who merely holds a **deferred DB entitlement from a former employer**;
only the former generates a pension adjustment that consumes RRSP room.

*Required change (future):* add an explicit `currentPensionPlanMember` (or
equivalent) intake input, and drive PA uncertainty and the resulting
registered-recommendation withholding from current membership rather than from
pension entitlement alone.

## Opened by Batch 0D (not implemented)

- **Non-eligible (CCPC) dividends [G].** `nonreg.ts` deliberately refuses a
  non-eligible yield rather than taxing one at eligible-dividend rates. Needs
  per-province non-eligible gross-up and dividend tax credits in the verified
  rules layer before the yield vector accepts the component.
- **Intake for explicit yield vectors.** `AccountInput.yields` exists and is
  honoured by the engine, but nothing in the wizard collects it; every plan
  still resolves yields from the legacy `mix`.
- **Terminal-year return (§7.8).** Until the estate is modelled with a real
  final return, the automatic withdrawal-order tie-break stays APPROXIMATE.
- **Indexation rate as an intake assumption.** `PlanInputs.indexationRate`
  defaults to the plan's inflation assumption and has no UI control; CRA
  indexation and price inflation are not the same series.


## New Brunswick locked-in unlocking — UNSUPPORTED, to implement

FCNB gives the one-time partial unlock as the **lesser of three times the
annual amount or 25% of the LIF balance**, taken from a LIF, destination RRIF,
with no stated age condition
(https://fcnb.ca/en/personal-finances/pensions-and-retirement/pension-transfers-and-withdrawals,
verified 2026-08-21). The prior flat 25%-at-55-to-an-RRSP record overstated the
entitlement and was withdrawn (Batch 0C follow-up).

To implement, two things must be confirmed with FCNB:
1. the precise meaning of "the annual amount" (LIF maximum for the year, or the
   amount actually withdrawn), and
2. whether the lesser-of test is struck at the moment of application.

Until then all three NB components stay UNSUPPORTED and NB locked-in results are
withheld, never substituted from another jurisdiction.

---

## Batch 0D audit of `nonreg.ts` (2026-08-21) — two latent findings

Both are latent: `AccountInput.yields` is optional, no fixture sets it, and no
UI collects it, so neither is reachable today. Recorded only; **no code change,
no test change, no anchor movement** while 0D is held for review.

The rest of the module was audited and confirmed correct: distributions accrue
off the *expected* return while the balance moves by the *actual* (shocked)
return, so a bond fund still pays its coupon in a −20% year; a positive-return
legacy-`mix` year reproduces the pre-0D numbers exactly because
`interest + eligDiv` plus the `cg` share of the mix reconstitutes the total;
reinvested distributions raise ACB while a loss year lowers the balance, giving
a proper unrealized loss; `cgDist` is taxed at the 50% inclusion rate on the
same line as realized gains; and ROC driving ACB through zero realizes the
excess as a gain rather than leaving a negative ACB.

### D0D-1 [G] — an explicit "this account pays no distributions" is silently overruled

`resolveYields()` guards its explicit branch with
`if (v.interest || v.eligDiv || v.cgDist || v.roc) return v;`, and `nn()` maps
zero to zero. An account whose `yields` object is supplied but is **all four
zero** therefore falls through to legacy `mix` inference and is taxed on
distributions it was explicitly told it does not pay.

This is the class of error the project already ruled on in **Erratum 2**: a
client-asserted figure is a statement of fact and the engine must not overrule
it with an inference. Zero distributions is a real portfolio — an accumulating
ETF, a pure-growth holding — not an absent input.

*Required change:* branch on **presence of the `yields` object**, not on the
truthiness of its contents. Test: an all-zero explicit vector produces zero
taxable distributions in a positive-return year, while an absent vector still
falls back to `mix`.

**Must be fixed before any UI field for `yields` is exposed** — once an adviser
can type it, the failure is silent and taxes a client on income not received.

### D0D-2 [A] — inconsistent balance floor inside `decomposeReturn`

`growth` is computed from the raw `balance` while every yield is computed from
`bal = Math.max(0, balance)`. On a negative balance the two disagree and
`price` silently absorbs the difference. Balances should never go negative, so
this is cosmetic today. *Required change:* apply the floor once and use it
consistently, so a future caller cannot trip over it.

## Locked-in `oneTime` flag is carried but never enforced

`UnlockRule.oneTime` is present on every rule record and is read nowhere. It is
inert today because `maxUnlockPctAtAge` is constant with age for every one-time
jurisdiction, so no top-up can occur; the sequential-entitlement mechanism only
re-triggers for Manitoba, which is correctly `oneTime: false`.

*Required change when a second `fullUnlockAge`-style jurisdiction is added:*
enforce the flag as a guard. The federal record explicitly states that
unlocking less than 50% forfeits the remainder, so a partial exercise must not
leave a residual entitlement.

---

## Constants reconciliation follow-up (2026-08-21) — recorded from spec §13.3a

The §13.3 CONST-UNVERIFIED list was worked against CRA primary sources on
2026-08-21. Every reachable constant matched exactly; the federal brackets and
credits, the 2026 TFSA/RRSP limits, the full 25-entry RRIF minimum table, and
the ON/BC/AB brackets, BPAs, Ontario surtax and health premium are now VERIFIED
in the specification. What remains open is recorded here.

### ~~CR-1 [G]~~ provincial low-income tax reductions: RESOLVED 2026-12-09 for B.C. and Ontario (issue #101, Amendment CR-1)

*Resolved 2026-12-09.* `ProvinceTax.lowIncomeReduction` exists and `computeTax`
applies it for every person (specification §1.17). The figures in the original
entry below came from a payroll table and are not the final-tax amounts: the
2026 B.C. maximum is **$690** and the reduction is nil from net income of
**$44,952**. Four protected anchors were re-baselined with it (evidence file,
section 5).

Outstanding:

* dependants are not modelled, so the Ontario amounts for dependants and the
  higher-income-spouse rule of s.20(2) are not applied; the affected household
  is to be gated by the dependants input of issue #151, answered for every
  consumer plan by issue #160 (both open);
* the Ontario low-income individuals and families credit (LIFT) is not modelled;
* the Ontario 2026 amounts are to be confirmed against the 2026 Form ON428;
* every further jurisdiction cut under §14.3 must carry its own rule from
  final-tax sources, never from a payroll table.

*Original entry (2026-08-21):*

CRA T4032-BC: British Columbia gives a tax reduction of up to **$575** for
income at or below **$25,570**, phasing out at **3.56%** of income above that
and reaching zero at **$41,722**. Ontario has an equivalent provision.

`ProvinceTax` has no field for it and `computeTax` does not apply it, so
provincial tax is **overstated** for any client in that band — up to $575 a year
for a modest-income BC retiree, every year of the projection. Conservative in
direction, hence [G] not [C].

*Required change:* add the low-income reduction (maximum amount, income
threshold, phase-out rate) to the tax-jurisdiction rules record and apply it in
`computeTax`. §14.3 now carries the row. **The field must exist before the
remaining ten jurisdictions are cut**, or all thirteen records will need
re-cutting — the same trap already flagged for non-eligible dividend credits.

### ~~BC-2 [A]~~ — BC's pension income amount is indexed but should not be — RESOLVED 2026-08-21

*Fixed 2026-08-21. **Resolved:** per-jurisdiction `penAmtIndexed` flag.*

**Statutory basis:** BC Income Tax Act, R.S.B.C. 1996, c. 215, s.4.32 fixes the
pension income tax credit base at the **smaller of $1,000 and eligible pension
income**. It is a fixed statutory dollar amount, not an indexed one; the BC
credits table marks it "not indexed" ($1,000 in both 2025 and 2026).

**Fix:** added an optional `penAmtIndexed` field to `ProvinceTax` (defaults to
true). BC sets it `false`; `indexProvince()` now carries `penAmt` through
unchanged when the flag is false, so BC stays at exactly $1,000 in every
derived year (2026, 2030, 2031, 2055 pinned by tests). Ontario and Alberta
pension amounts still index (pinned by a new test asserting `×(1+r)^5` to
2031). This is a general per-jurisdiction mechanism, not a BC magic case.

Golden anchors are Ontario fixtures and were unaffected: **201,470 / 411,408 /
1,762,590**. 268 tests pass, clean typecheck.

### CR-2 — constants still CONST-UNVERIFIED (launch blocker, §11.4)

- ~~**Provincial age amounts / age thresholds / pension income amounts**~~ —
  **struck 2026-08-21.** ON $6,342 / $47,210 / $1,796 verified against CRA Form
  TD1ON 2026 (`td1on-26e.pdf`) and unchanged; BC $5,927 / $44,119 / $1,000
  verified (age amount and threshold corrected earlier the same day); AB
  $6,345 / $47,234 / $1,753 verified and corrected. All pinned by tests in
  `taxYears.test.ts`.
- ~~**Provincial dividend tax credits**~~ — **struck 2026-08-21.** ON 10%
  (Ontario.ca *Ontario dividend tax credit*, updated 2026-04-27), BC 12% (BC
  *basic personal income tax credits*, 2026 table), AB 8.12% (Alberta PITA s.21
  as amended by Bill 35, for 2021 and subsequent taxation years). All three
  match the live values; nothing changed.
- **FSRA Ontario LIF maximum table digits** (`ON_LIF_MAX`, ages 50–89) — the
  rule is VERIFIED but the fifty percentages have not been compared line by
  line the way the RRIF table now has been. FSRA's consumer table page 404s and
  the guidance page returns the surrounding text without the table
  (2026-08-21). Note: this table is **not** an annual refresh item — FSRA's
  guidance floors the reference rate at 6% and the table stands unless the
  November CANSIM V122487 rate exceeds it, so what it needs is a periodic
  check that the floor still binds (recorded in spec §13.3a).
**Struck 2026-08-21 — `cppAvgNew65`, and it was WRONG.** Canada.ca's CPP "How
much you could receive" page publishes $877.01/month for July-September 2026,
i.e. **$10,524.12/year**, not the 10,464 ($872/month) the code carried. The
constant has been corrected and pinned by `estimates.test.ts`. It is a
statistic used only by the estimator, no fixture uses the estimator, and no
golden anchor moved. It is a **quarterly** figure and needs re-pulling on that
cadence. This is the first confirmed constant defect of the verification pass.

**Struck 2026-08-21 — federal eligible-dividend constants.** CRA's T5 Guide
states the 38% gross-up and the 15.0198% federal dividend tax credit on the
taxable eligible dividend for 2012 and later, confirming `divGrossUp = 1.38` and
`fedDivCredit = 0.150198` exactly. VERIFIED, no behaviour change. The
**provincial** dividend tax credits (ON 10%, BC 12%, AB 8.12%) remain
outstanding.

**Struck 2026-08-21 — CPP/OAS maximums.** Every other CPP and OAS constant
(`cppMax65`, the four survivor/combined figures, `cppDeathBenefit`, `oasMax65`,
`oasMax75`, and `oasThreshold` a second time) was re-verified against the ESDC
July–September 2026 quarterly table, which is the current quarter, clearing the
§13.2 staleness concern. OAS amounts move quarterly, so this record needs
re-pulling on a three-month clock rather than annually.

**Confirmed, not a defect.** The two published OAS recovery upper bounds
($155,109 for 65–74, $161,088 for 75+) are reproduced by `computeTax` capping
the recovery at the OAS actually received; no fixed upper bound and no
age-specific constant exists in the code. Pinned by a derived test in
`engine.test.ts`.



## CPP-5 [C] — combined retirement + survivor CPP must be implemented from CPP s.58(2) (2026-08-21)

*Canonical identifier: **CPP-5**. The residual reduction-structure and base-cap work
was labelled CPP-1 before and during the E1 commit; CPP-1 is retired as a label for
it and must not be reopened under that name.*

**Discovered:** overnight independent review of `benefits.ts` against primary law. **Not implemented in this pass — behaviour deliberately unchanged.** Full statement and citations: `docs/AGENT-STATUS.md`, OPEN [C] entry.

**Today:** `cppSurvivorBenefit` applies `b = min(b, max(0, cppCombinedMax × infFac − survOwnCpp))`, where `survOwnCpp` is the survivor's pension **as actually received** (post-`cppFactor`).

**Law:** **CPP, R.S.C. 1985, c. C-8, s. 58(2)**, read with s. 46 — <https://laws-lois.justice.gc.ca/eng/acts/C-8/section-58.html>.

- The survivor's own retirement pension enters under **s.46(1) disregarding s.46(3)–(6)** (early/late adjustment), adjusted only per **s.45(2)** — i.e. **unadjusted for claiming age**.
- **s.58(2)(c)** (65+, post-1997 retirement pension) reduces **component-by-component**: A−B, where **B = the lesser of 40% of the deceased-derived survivor component and 40% of the survivor's own corresponding unadjusted retirement-pension portion**. Parallel formulas cover the enhanced (post-2019) portions.

**Direction of error today:** understates for deferrers (can zero the benefit entirely — an outcome the tool's own deferral recommendations create); overstates for early starters.

**Explicitly rejected shortcuts:** swapping `survOwnCpp` for `base65`; multiplying `cppCombinedMax` by the survivor's `cppFactor`; using the retirement maximum instead of the combined maximum. The three candidate readings recorded on the original audit entry are **superseded** — the Act gives a component formula, not a scalar ceiling.

**Required work:** a dedicated pass splitting base and enhanced portions, implementing the A−B reduction, sourcing the survivor's unadjusted own pension, and building fixtures for deferrer / early-starter / 65-crossing cases. `cppCombinedMax` becomes a cross-check.

**Status vocabulary:** the `cppCombinedMax` **value** stays **VERIFIED**; the **application rule** is **APPROXIMATE (legacy conservative shortcut)** and must never be presented as exact client-facing.

**Gate:** Phase 0 approval and Phase 1 start are blocked until this is resolved.

**Status note (2026-12-02, issue #98, supported calculation ratified by the
owner):** a component-level s.58(2)(a) and (c) path supersedes draft PR #119.
It runs only when both spouses carry explicit CPP component records, falls back
to the legacy rule with a named reason in every unsupported case, and is
registered as `cpp.survivorS58Components` (APPROXIMATE, advice-gated). The
specification amendment is applied (§4.4, §13.2, §13.3; revision-history row
"Amendment CPP-5"). Evidence: `docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md`;
ratified wording: `docs/PROPOSAL-CPP-5-S58-2-SPEC-AMENDMENT.md`.
**This entry is not closed.** Ratification covers the supported calculation
only: the legacy rule stays OPEN [C] for every plan without component records,
nothing is VERIFIED, and the gate above is unchanged. The remaining statutory
coverage gaps are tracked in issue #125 and the user-facing inputs in issue
#124.


## AB-1 — Alberta 2026 pension income amount — RESOLVED 2026-08-21 (no longer open)

Opened and closed on 2026-08-21. Recorded here only so the other agents do not
re-open it.

The engine carried `TAX_2026.provinces.AB.penAmt = 1685`, the **2024** amount.
The item was held open because the 2026 AB428 was not published and $1,753 was
only a derivation. The missing tier-1 source has since been located: **CRA Form
TD1AB, 2026 Alberta Personal Tax Credits Return (`td1ab-26e.pdf`), line 3**
states the Alberta pension income amount directly as the lesser of **$1,753** or
estimated annual pension. Checked **2026-08-21**.

`penAmt` is corrected to **1753** and pinned by test. The indexation *rule* was
already verified and unchanged: Alberta's pension income amount indexes
(2024 $1,685 -> 2025 $1,719 -> 2026 $1,753), so no jurisdiction carve-out is
needed and derived years now index from the verified 2026 value. Nothing about
Alberta's pension income amount remains CONST-UNVERIFIED.

---

## LIF-1 [A] — LIF/RRIF age keying has no date-of-birth precision

Recorded 2026-08-21 alongside the Ontario LIF Appendix A correction.

FSRA Appendix A (and the RRIF minimum table) are keyed by the age **attained
during the year**. The engine models whole years and holds no date of birth, so
the projection row age is used directly as that key. For a plan started before
the client's birthday, the applicable row can be one age step ahead of the
engine's row, so the modelled maximum is **conservative** in the start year.

Deliberately not "fixed" with a constant offset: an unconditional `age + 1`
would be wrong for every client whose birthday has already passed, and would
re-encode the unstated January-1 convention the Appendix A correction removed.
The real fix is an optional DOB (or birth month) on `PersonInput` feeding a
sub-annual age basis, and it must be applied consistently to the RRIF minimum
table at the same time.

## LIF-2 — audit the RRIF minimum table's age basis

Split out from the Ontario LIF correction, which deliberately left RRIF logic
untouched. `rrifMin` should be confirmed against the CRA basis (age **at the
start of the year**, i.e. December 31 of the preceding year) rather than the
"attained during year" basis Appendix A uses. If the two tables genuinely take
different age bases, the engine currently keys both off the same row age and one
of them is off by a year. Verify before Phase 1; no code change until verified.

## E1 follow-ups

- **CPP-5 [C] — OPEN.** Only Defect A (the own-pension argument passed to s.58)
  was corrected in E1. The reduction structure of the combined-benefit ceiling is
  still unverified against CPP s.58(2), as is the 25%-of-MPEA base-portion cap.
  Survivor rows are APPROXIMATE and advice is gated until this is resolved.
- **VALID-1 coverage.** Only the CPP survivor components report a
  `ComponentStatusEntry` today. Locked-in jurisdiction records, the approximate
  after-tax estate rule and the CONST-UNVERIFIED constants should be migrated onto
  the same machine-readable channel so the gates can act on them too.
- **PR-1 caller migration.** `projection()` still defaults to the system clock
  when `startYear` is omitted. Saved plans should eventually persist an explicit
  start year so a reopened plan reproduces its original figures exactly.

## E2 follow-ups (recorded 2026-08-25 at the E2 ratification commit)

- **E2-1 [C] — IMPLEMENTED, AWAITING INDEPENDENT AUDIT.** Step 2 now restricts a transfer out of a
  pre-existing LIF to its current balance less the minimum owed on opening FMV.
  Step 6a pays the retained minimum, so `rrif.transferRetention` does not engage
  and the path is no longer withheld. An independently tested invariant guard
  remains for an actual at-transfer under-retention state; the enforced path is
  expected not to reach it. Establishment-year funds retain zero. A LIRA/DCPP
  proven to have converted in a prior projection year retains a later transfer-
  year minimum, while ambiguous already-converted intake accounts remain
  excluded. `lockedInGoldenFixturePlan()`
  is unchanged and proves the age-65 path is feasible. Its rounded anchors remain
  113,283 / 131,458. Retention-capped progress records only the share actually
  moved, so post-transfer growth cannot strand a residual LIF. Compliance is
  tested immediately after transfer; a later market loss does not retroactively
  engage the defensive WITHHELD gate.

- **E2-2 [A] — the draw solver's lumpy age-60 registered withdrawal.** On the
  locked-in fixture the solver takes a single large registered draw at age 60
  (+17,705, +3,172 of tax in that one year) rather than smoothing across
  adjacent years. Pre-existing solver behaviour that R-3 exposed rather than
  caused; not an E2 defect. Revisit when the draw solver is next opened.

---

## PAY-1 Employee CPP, CPP2 and EI premiums (issue #129): implemented for Ontario employees

Before this change, `payroll.employeePremiums` was UNSUPPORTED and engaged in
every year with employment income. Spendable cash was overstated, and advice
was withheld for every employed household. Issue #129 implements the
supported case: Ontario, `PersonInput.employ`, default contributions. It
deducts the premiums from cash, deducts enhanced contributions under ITA
s.60(e.1), and applies the federal and Ontario credits on base CPP and EI under
ITA s.118.7 and ON428.

Independently verified on 2026-12-07 (evidence file, section 11).

Outstanding:

* the Canada employment amount (ITA s.118(10)) is not modelled, so federal tax
  for an employed person is overstated by about $210 in 2026. Disclosed with
  every supported result; modelling it is a separate methodology change;
* the Ontario low-income workers credit and the Canada workers benefit are not
  modelled (the Ontario tax reduction is issue #101);
* the month-by-month proration in the years of the 18th and 70th birthdays and
  the year a CPP pension starts, the election to stop contributing at 65 to 69,
  and more than one employer;
* verifying BC and AB from their own provincial forms before either is added.

---

## OPT-1 Evaluation core, first-year surplus and debt allocations (issue #131): proposed, awaiting ratification

Implements the first part of the optimization work (proposal on #127). The
first-year surplus now deducts debt payments (before $24,647, after $1,847 on
the evidence plan). Adds `src/lib/planning/optimize/` (`evaluateAction`,
verified / illustrative / withheld basis, ordering by stated priorities only,
debt allocations, `debtFreeTimeline`), optional debt terms, the extra-payment
lever and the UNSUPPORTED `debt.interestDeductibility` component, which
`projection()` engages only when a run is asked to make an extra payment on
a debt not stated as non-deductible. No protected value moves. Specification
§9.8 (Amendment OPT-1) is awaiting the owner's exact-SHA authorization.
Evidence: `docs/OPTIMIZE-131-EVIDENCE.md`.

Outstanding:

* deductible interest (ITA s.20(1)(c)) is not modelled in any projection. A
  comparison that directs an extra payment to a deductible or
  unknown-deductibility debt is withheld; a plan that merely holds such a
  debt is projected without the deduction and engages nothing (for #151 and
  the consumer-deployment conditions in #164);
* the scenario server functions pass a client patch to `runScenario` without
  checking its fields. The extra-payment lever is safe on that path (the run
  carries the blocker), but the patch should be validated there;
* every multi-year evaluation is illustrative at best, because any plan past
  the last published tax year engages `taxYear.derived`;
* mortgage renewal is recorded, not modelled; the +2-point rate shift and the
  priority-to-measure mapping of §9.8.6 await ratification with this
  amendment. The −2-point return shift is an internal alpha scenario
  assumption (owner decision of 2026-12-09), defined once and configurable;
* only fill-in-turn allocations are generated; proportional splits are not;
* registered saving destinations (#132), CPP/OAS timing (#133) and the
  coordinated plan (#134) build on this core.

## PEN-1 Workplace pension contributions (issue #149): proposed, awaiting ratification

Before this change the engine had no model of what a member pays into a
workplace pension: a defined-benefit member's contribution was neither taken
from pay nor deducted, a DCPP `contrib` was paid from household cash with no
deduction, and no employer money existed. Issue #149 adds the optional
`PersonInput.pensionContribution` (withheld from pay, deducted under ITA
s.147.2(4) and s.8(1)(m)), the optional `AccountInput.employerContrib` and
`employerContribEnd` (DCPP only; refused on every other account type), makes
the existing DCPP `contrib` deductible as the member's own contribution, and
engages the UNSUPPORTED `pension.memberContributionUnrecorded` for a working
member of a workplace pension whose contribution is not recorded. No protected
value moves. Specification §1.18 (Amendment PEN-1) is awaiting the owner's
exact-SHA authorization. Evidence: `docs/PENSION-CONTRIBUTIONS-149-EVIDENCE.md`.

Outstanding:

* a pension contribution is made only while the plan's member is alive and
  has employment income and, for a DCPP, the account is in its accumulation
  stage (before its conversion age); a contribution that continues during a
  leave, a disability or a period of reduced pay (prescribed compensation) is
  not modelled, and one the recorded pay does not support before retirement
  is refused (`pension.contributionNotSupportedByPay`); a contribution
  entered past the conversion age while pay continues is not applied and
  withholds advice (`pension.contributionAfterConversion`);
* no statutory or plan limit is applied to the amount contributed beyond the
  year's employment income: the money purchase limit, the 18% of compensation
  test and plan terms are issue #233;
* the profile mapping (#150) still blocks the plans this unblocks;
* the pension adjustment is not derived from contributions (RRSP room in later
  years); one contribution amount for all pay; past-service purchases,
  additional voluntary contributions and contribution holidays are not
  modelled;
* the provincial effect is verified against Form ON428 only; B.C. and Alberta
  forms were not read;
* an employer contribution to a group RRSP (taxable and pensionable,
  deductible by the member as an RRSP contribution) is refused, not modelled;
  employer matching formulas are #139.
