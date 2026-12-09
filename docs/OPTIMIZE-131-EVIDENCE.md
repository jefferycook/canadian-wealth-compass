# Issue #131: evaluation core, first-year surplus and debt allocations (evidence)

Status: **proposed, awaiting independent methodology review and the owner's exact-SHA authorization.** Specification text: §9.8 (Amendment OPT-1, awaiting ratification). Synthetic data only.

## 1. First-year surplus (step 1, acceptance criterion 1)

`projection()` funds `spendTarget = spend + contributions + … + liabPay` (projection.ts step 8). `cashflowView` in `levers.ts` computed `afterTax − currentSpend − contributions`, omitting `liabPay`.

Test: `src/lib/planning/optimize/surplus.test.ts`, written first and run on unmodified main (tip `450686d`), where it failed:

```
AssertionError: expected 24647 to be 1847
```

Plan: one Ontario earner, 45, employment $110,000, current spend $50,000, TFSA contribution $6,000/yr, a mortgage ($200,000 at 5%, $18,000/yr) and a car loan ($12,000 at 7%, $4,800/yr); start year 2026.

| first year | before | after |
|---|---|---|
| after-tax income | 80,647 | 80,647 |
| current spending | 50,000 | 50,000 |
| contributions | 6,000 | 6,000 |
| debt payments | *(omitted)* | 22,800 |
| **surplus** | **24,647** ($2,054/mo) | **1,847** ($154/mo) |

The corrected figure equals the projection's own year-one `afterTax − spendTarget` (1,847.36, the amount the surplus sweep deposits). A plan without debts is unchanged.

Callers: `simulateLevers` (levers.ts) and `plans.functions.ts` pass the view through unchanged and now receive the corrected figure. `src/components/plan/PlanLevers.tsx` displays it in the "Surplus cash flow" figure and uses it as the suggested extra saving (`suggestedSaving`), so for a household with debts both now fall by the debt payments. Its caption read "…after tax, less spending and contributions."; it now reads "…after tax, less spending, contributions and debt payments." when the plan has debt payments, and is unchanged otherwise. That one-line caption change is the only edit outside the permitted-files list of the issue; it is made under step 1 of the issue ("correct it and every caller") and is identified separately in the pull request for the owner's approval.

## 2. Default path unchanged (acceptance criterion 2)

Compared on unmodified main and on this branch, for the seven Phase 0 frozen plans under both `projection()` and `runPlan()` at start year 2026 (sha256 of the JSON):

* `rows`: identical for all 14 runs;
* `summarize()` output (summary, chart, years, validity, advice gate, disclosures): identical for all 14;
* full `ProjectionResult`: identical once the single new `debt.interestDeductibility` entry is removed from `componentStatuses`. That entry appears because the result lists every registry component (`ComponentStatusTracker.entries()`), and the issue requires the new component to be in the registry. Without an extra payment it is `engaged: false` in every projection and changes no validity, gate or figure.

All seven F0-1 anchors, the F0-2 to F0-4 values and every VERIFIED flag are unchanged; the protected freeze suite passes. Tests: AC2 block of `optimize.test.ts` (empty extra-payment list byte-identical on five frozen plans; optional fields set to null leave rows and statuses identical; the new component is never engaged without an extra payment).

### 2a. Where the deductibility component engages

`projection()` engages `debt.interestDeductibility`, in every year of the run, when the run is asked to make an extra payment (an amount above zero) on a debt whose `interestDeductible` is anything other than `false`. Tests ("an extra payment on a debt not stated as non-deductible engages the component in the run"): engaged for `true`, `null` and absent; not engaged for `false`; engaged by the direction even when no payment ends up being made (retired payer, zero cap). Every row of such a run carries the reason `DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED`.

Why by direction and not by payment made: a deductible variable-rate debt of $1,000 at 5% with a scheduled payment of $1,060 and a contractual minimum of $1,160 is cleared by the scheduled payment at 5% (1,050 ≤ 1,060) but not at 7% (1,070 > 1,060). Engaging only when a payment is made showed the comparison at the stated rate and withheld it at the higher rate, with the higher-rate interest figure (0.70) still returned. By direction, both are withheld (test "a figure of the higher-rate run is never shown when that comparison is withheld"). Independently of that, the shifted-rate interest figure is computed only when the higher-rate comparison is itself shown (`interestAvoidedOn`; test "the shifted-rate figure is computed only when the higher-rate comparison is shown"), and an invariant test checks every allocation of a mixed fixture ("holds for every allocation: no figure beside a withheld comparison").

The first candidate engaged the component only inside `evaluateAction`. `ScenarioPatch.extraDebtPayments` is also reachable through `runScenario` directly (the scenario server functions pass a patch through), and on that path a payment on a deductible debt returned figures with no blocker at all. Engaging it where the lever is applied closes that: test "the scenario layer carries the blocker on every path" shows `runScenario` and the existing comparison gate (`runScenarioSet`, `adviceGateForComparison`) both carry it, with no change to that code. On those surfaces it behaves as any engaged non-VERIFIED component does (advice withheld, rows approximate, reason shown); the withheld result with no measure is the evaluation core's.

## 3. Hand-derived fixtures (acceptance criterion 3)

Convention, matching projection.ts step 8: annual interest on the opening balance, then the scheduled payment, then the extra payment, each capped at the balance; inflation 0; the payer works 20 more years. Arithmetic in exact fractions, independent of the engine.

Expected feasible sets for $100/month ($1,200/yr), fixed rate and not deductible unless stated:

| fixture | feasible set | interest avoided |
|---|---|---|
| two debts, 5% and 8%, allowance $5,000 each | save $100; $100 on 5%; $100 on 8% (filling one then the other duplicates the single-debt case) | 634.47; 1,307.30 |
| allowance $600 < $1,200 | save $100; $50 on the mortgage + $50 saved ($100 on the mortgage is not feasible) | 1,260.84 |
| unknown prepayment terms | save $100 only; the debt is reported `PREPAYMENT_TERMS_UNKNOWN` | none |
| variable rate, 5% | save $100; $100 on the HELOC, labelled rate-dependent | 634.47 at 5%; 1,049.63 at 7% |
| deductible | save $100 (shown); $100 on the loan **withheld**: no measure, no interest figure, no sensitivity run | none shown |
| couple, the payer (43) dies at 45 | save $100; $100 on the loan for two years only | 533.34 |

### A: $10,000 at 5%, $2,000/yr

**Scheduled payment only**: total interest 1797.13078125

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 500.00000000 | 2000.00000000 | 0.00 | 8500.00000000 |
| 2 | 425.00000000 | 2000.00000000 | 0.00 | 6925.00000000 |
| 3 | 346.25000000 | 2000.00000000 | 0.00 | 5271.25000000 |
| 4 | 263.56250000 | 2000.00000000 | 0.00 | 3534.81250000 |
| 5 | 176.74062500 | 2000.00000000 | 0.00 | 1711.55312500 |
| 6 | 85.57765625 | 1797.13078125 | 0.00 | 0.00000000 |

**With $1,200/yr extra**: total interest 1162.66250000

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 500.00000000 | 2000.00000000 | 1200.00 | 7300.00000000 |
| 2 | 365.00000000 | 2000.00000000 | 1200.00 | 4465.00000000 |
| 3 | 223.25000000 | 2000.00000000 | 1200.00 | 1488.25000000 |
| 4 | 74.41250000 | 1562.66250000 | 0.00 | 0.00000000 |

Interest avoided = 1797.13078125 − 1162.66250000 = **634.46828125** (reported 634.47).

### B: $10,000 at 8%, $2,000/yr

**Scheduled payment only**: total interest 3292.63596831

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 800.00000000 | 2000.00000000 | 0.00 | 8800.00000000 |
| 2 | 704.00000000 | 2000.00000000 | 0.00 | 7504.00000000 |
| 3 | 600.32000000 | 2000.00000000 | 0.00 | 6104.32000000 |
| 4 | 488.34560000 | 2000.00000000 | 0.00 | 4592.66560000 |
| 5 | 367.41324800 | 2000.00000000 | 0.00 | 2960.07884800 |
| 6 | 236.80630784 | 2000.00000000 | 0.00 | 1196.88515584 |
| 7 | 95.75081247 | 1292.63596831 | 0.00 | 0.00000000 |

**With $1,200/yr extra**: total interest 1985.33120000

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 800.00000000 | 2000.00000000 | 1200.00 | 7600.00000000 |
| 2 | 608.00000000 | 2000.00000000 | 1200.00 | 5008.00000000 |
| 3 | 400.64000000 | 2000.00000000 | 1200.00 | 2208.64000000 |
| 4 | 176.69120000 | 2000.00000000 | 385.33 | 0.00000000 |

Interest avoided = 3292.63596831 − 1985.33120000 = **1307.30476831** (reported 1307.30).

### C: $20,000 at 6%, $3,000/yr, allowance $600

**Scheduled payment only**: total interest 6315.63122992

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 1200.00000000 | 3000.00000000 | 0.00 | 18200.00000000 |
| 2 | 1092.00000000 | 3000.00000000 | 0.00 | 16292.00000000 |
| 3 | 977.52000000 | 3000.00000000 | 0.00 | 14269.52000000 |
| 4 | 856.17120000 | 3000.00000000 | 0.00 | 12125.69120000 |
| 5 | 727.54147200 | 3000.00000000 | 0.00 | 9853.23267200 |
| 6 | 591.19396032 | 3000.00000000 | 0.00 | 7444.42663232 |
| 7 | 446.66559794 | 3000.00000000 | 0.00 | 4891.09223026 |
| 8 | 293.46553382 | 3000.00000000 | 0.00 | 2184.55776407 |
| 9 | 131.07346584 | 2315.63122992 | 0.00 | 0.00000000 |

**With $1,200/yr extra capped at $600**: total interest 5054.78964035

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 1200.00000000 | 3000.00000000 | 600.00 | 17600.00000000 |
| 2 | 1056.00000000 | 3000.00000000 | 600.00 | 15056.00000000 |
| 3 | 903.36000000 | 3000.00000000 | 600.00 | 12359.36000000 |
| 4 | 741.56160000 | 3000.00000000 | 600.00 | 9500.92160000 |
| 5 | 570.05529600 | 3000.00000000 | 600.00 | 6470.97689600 |
| 6 | 388.25861376 | 3000.00000000 | 600.00 | 3259.23550976 |
| 7 | 195.55413059 | 3000.00000000 | 454.79 | 0.00000000 |

Interest avoided = 6315.63122992 − 5054.78964035 = **1260.84158957** (reported 1260.84).

### E: variable, at 5% +2 points = 7%

**Scheduled payment only**: total interest 2749.77257969

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 700.00000000 | 2000.00000000 | 0.00 | 8700.00000000 |
| 2 | 609.00000000 | 2000.00000000 | 0.00 | 7309.00000000 |
| 3 | 511.63000000 | 2000.00000000 | 0.00 | 5820.63000000 |
| 4 | 407.44410000 | 2000.00000000 | 0.00 | 4228.07410000 |
| 5 | 295.96518700 | 2000.00000000 | 0.00 | 2524.03928700 |
| 6 | 176.68275009 | 2000.00000000 | 0.00 | 700.72203709 |
| 7 | 49.05054260 | 749.77257969 | 0.00 | 0.00000000 |

**With $1,200/yr extra**: total interest 1700.14250000

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 700.00000000 | 2000.00000000 | 1200.00 | 7500.00000000 |
| 2 | 525.00000000 | 2000.00000000 | 1200.00 | 4825.00000000 |
| 3 | 337.75000000 | 2000.00000000 | 1200.00 | 1962.75000000 |
| 4 | 137.39250000 | 2000.00000000 | 100.14 | 0.00000000 |

Interest avoided = 2749.77257969 − 1700.14250000 = **1049.63007969** (reported 1049.63).

### F: A's loan, extra for two years only (the payer dies at 45)

**With $1,200/yr extra in years 1 and 2**: total interest 1263.79562500

| year | interest | scheduled | extra | closing |
|---|---|---|---|---|
| 1 | 500.00000000 | 2000.00000000 | 1200.00 | 7300.00000000 |
| 2 | 365.00000000 | 2000.00000000 | 1200.00 | 4465.00000000 |
| 3 | 223.25000000 | 2000.00000000 | 0.00 | 2688.25000000 |
| 4 | 134.41250000 | 2000.00000000 | 0.00 | 822.66250000 |
| 5 | 41.13312500 | 863.79562500 | 0.00 | 0.00000000 |

Interest avoided = 1797.13078125 − 1263.79562500 = **533.33515625** (reported 533.34).

The interest avoided is computed over the years in which the projection makes the payment. The projection runs a second person, and honours a death age, only for a couple. Test "the interest avoided describes the payments the projection actually makes": a single plan whose draft carries a death age of 47 still pays for three years (figure A, 634.47; the first candidate reported 533.34 there while the projection paid three years), and the couple above pays for two (533.34), each matching the projected balances.

## 4. Basis (acceptance criterion 4)

The same allocation ($100/mo extra on a $10,000 loan at 5%), in `optimize.test.ts` "basis (AC4)":

* one projected year (2026, published tables): every engaged component VERIFIED → `verified`, no blockers;
* two years: `taxYear.derived` (APPROXIMATE) engaged by both runs → `illustrative`, reason `TAX_YEAR_DERIVED`;
* the loan marked deductible: `debt.interestDeductibility` engaged by the alternative projection → `withheld`, reason `DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED`, and the result has no `baseline`, `alternative` or `difference` key.

A withheld allocation (`debtAllocations`) carries the split that was asked about, the blocking components and nothing calculated: its keys are `id`, `label`, `debts`, `savingMonthly`, `evaluation`. The first candidate still returned `interestAvoided` (634.47, labelled contractual) beside a withheld evaluation; that pre-tax figure is exactly what an unmodelled deduction makes misleading, so it is no longer computed for a withheld allocation (test "a deductible debt: the comparison is withheld").

Feasibility does not depend on the basis. With the baseline's first-year accessible balance as the stated reserve, the $100 repayment is rejected (`RESERVE_DRAWN_DOWN`) whether the loan is deductible or not; the first candidate skipped the reserve for a withheld allocation (test "applies the reserve to a withheld allocation too").

## 5. Ordering (acceptance criterion 5)

Same three results (two-debt fixture): no priorities → unordered (`NO_STATED_PRIORITIES`); `["financial_security"]` → 8%, 5%, save, positions 1, 2, 3; `["liquidity"]` → save first, then the two repayments **sharing position 2** (each lowers the first-year accessible balance by the same $1,200, so liquidity does not separate them). `legacy` makes the ordering illustrative (`ORDERING_BY_APPROXIMATE_ESTATE`). Withheld results take no position.

The mapping from each stated priority to the one measure it compares is a single table, `PRIORITY_MEASURES` (specification §9.8.6): retirement age met; fewer shortfall years; lower sum of year-end debt to the first retirement; higher lowest accessible balance to the first retirement; higher after-tax estate (approximate, so always illustrative). An ordering reports what it compared (`comparedBy`); test "the priority-to-measure mapping is one table, and an ordering says what it compared".

Results that are equal on every stated priority share a position; they are listed in the order supplied, which carries no preference. `["retirement_age"]` and `["lifestyle"]` leave all three at position 1 here (every alternative meets the retirement age and has no shortfall); adding `financial_security` after either separates them (test "results the stated priorities do not separate share a position"). The first candidate reported a strict order in these cases, decided by input order.

## 6. Determinism and run time (acceptance criterion 6)

Largest fixture: a couple, inflation 2%, four debts (mortgage, variable HELOC, car loan, credit card), $500/month → 18 feasible allocations, each a full evaluation, plus the rate-stress and lower-return runs. Two runs give byte-identical JSON. Run time: **about 1.5 to 1.8 seconds** on the containers used (printed by the test as `[#131 AC6]`). Enumeration is bounded at five prepayable debts; a sixth refuses the whole request with `TOO_MANY_PREPAYABLE_DEBTS` rather than throwing or truncating.

## 7. Sources and stated shifts

* Rate shift +2 points: OSFI, *Minimum qualifying rate for uninsured mortgages* (https://www.osfi-bsif.gc.ca/en/supervision/financial-institutions/banks/minimum-qualifying-rate-uninsured-mortgages): the greater of the contract rate plus 2% and a floor of 5.25%. Used only as a published size for a borrowing-cost stress; not a forecast. Checked again on 2026-12-09: OSFI's page gives the current rate as "The greater of the mortgage contract rate plus 2% or 5.25%" and describes the buffer as currently 2%, reviewed at least annually. OSFI reviews the rate each December, so the figure should be re-checked after this year's announcement.
* Return shift −2 points: applied to both return assumptions. Accepted by the owner on 2026-12-09 as an internal alpha scenario assumption. It is not a forecast, not a statistically derived range and not a worst case, and the output states that beside the run.
* Both sizes are defined once (`DEFAULT_SENSITIVITY`), can be replaced per request (`DebtAllocationOptions.sensitivity`; a size that is not a positive number is treated as not stated), and are stated in every report with what they are (`report.sensitivity`). Test "the sensitivity sizes are defined once, stated in the output and configurable": with a 3-point rate shift the 5% HELOC is evaluated at 8% and avoids the hand-derived 1,307.30 of figure B.
* No statutory figure is introduced. Deductibility of interest (ITA s.20(1)(c)) is not modelled; it is the reason the comparison is withheld.

## 8. Limitations

See §9.8.11 of the specification. In short: allocations redirect part of the existing surplus sweep, and where that sweep already reaches the non-registered account, "save the amount" is the baseline itself (zero difference, as in the two-debt fixture); only fill-in-turn allocations are generated, so proportional splits are not evaluated; extra payments are indexed and stop at the payer's retirement; fixed rates are assumed to continue past renewal; accessible balances are TFSA plus non-registered only; feasibility is judged on the first year, and an amount above the first-year surplus is evaluated, flagged `exceeds` and funded from the plan's accounts; a scheduled payment below the contractual minimum is topped up only while the payer works, against a baseline that does not meet it; at most five prepayable debts are enumerated; `runScenario` uses the calendar year, so figures move with the date.

Two consequences worth stating plainly:

* Every plan that runs past the last published tax year engages `taxYear.derived` (APPROXIMATE). `verified` is therefore reachable only for a one-year plan today; every multi-year evaluation is `illustrative` at best.
* Under Auto, each run selects its own withdrawal order. The measures report the order each run used and the difference reports `withdrawalOrderChanged`, so a comparison that includes a change of order is identifiable.

## 9. Requests refused whole

`debtAllocations` returns no allocation, one entry in `rejected` with `id: "all"`, and an unordered result when: no amount above zero is stated (`NO_AMOUNT_STATED`); the payer has no working years in the plan (`PAYER_NOT_WORKING`; the first candidate listed allocations with no effect at all there); more than five debts can take a prepayment (`TOO_MANY_PREPAYABLE_DEBTS`; the first candidate threw); or the minimum top-ups exceed the amount (`MINIMUMS_EXCEED_AMOUNT`). Test "refuses the whole request, with a reason, when it cannot be answered".

## 10. Debt-free timeline

Each entry has a status. A debt with no balance today is `already_repaid` and frees nothing (the projection makes no payment on it; the first candidate reported its scheduled payment as freed in the first year). `not_within_plan` is a debt its scheduled payment does not repay by the end of the plan.
