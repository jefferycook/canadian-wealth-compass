# Implementation / change log

Methodology baseline: `docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md` (v1.2 FINAL,
Errata 1–5).

---

## Batch 0A — Pension tax correctness — COMPLETE (approved 2026-08-20)

- Source-aware registered withdrawals (RRIF/LIF vs RRSP).
- One canonical `pensionEligible` stream.
- Bridge benefits are not pension-eligible by default (`sourceClass`,
  `eligibleAffirmed`); affirmation permitted only for `RPP_LIFETIME`.
- Pension-split endpoint regression protection; floating-point fix in the split
  search in `src/lib/planning/tax.ts`.

Regression anchors: single **$278,614**, couple **$554,616**.

## Batch 0B — RRSP / TFSA accumulation correctness — COMPLETE (approved 2026-08-21)

Implemented:

- **Room ledger** (`src/lib/planning/room.ts`): opening-year room authority,
  indexed statutory accrual, RRSP contribution room vs deduction limit,
  unknown-room handling, age-71 RRSP dormancy.
- **Asserted vs generated contributions.** Client-asserted contributions are
  recorded as fact; engine-generated saving is capped at legally available room
  and cascades TFSA → RRSP → NONREG.
- **Tax basis.** `computeTax` reduces net income by `rrspDeduction`, flowing
  through OAS recovery and phase-outs.
- **Intake.** CRA room fields (deduction limit, undeducted contributions,
  pension adjustment) collected in `PlanWizard.tsx`.

Targeted review corrections (accepted):

1. Registered-destination lump sums route through the owner's room ledger and
   cascade the remainder instead of bypassing enforcement or vanishing.
2. Current pension-plan membership is no longer inferred from owning a LIRA.
3. Deterministic (fixed-seed) property guard added in
   `src/lib/planning/room-guard.test.ts`: generated registered contributions can
   never exceed legally available room.

Verification at approval: **161 tests passing**, clean typecheck.

Regression anchors: Batch 0A single **$278,614**, Batch 0A couple **$554,616**,
Batch 0B accumulation **$2,254,682**.

Status: **Batch 0B complete.**

## Batch 0C — Locked-in safety — COMPLETE (implemented 2026-08-21, awaiting approval)

Contract: canonical spec v1.2 FINAL + Erratum 4 / §13.2a.

Implemented:

- **No Ontario fallback.** `unlockRule()` throws for an unknown/absent pension
  jurisdiction; `tryUnlockRule()` is the non-throwing UI path.
- **Component-level status (§13.2a).** Each rule carries `unlockEntitlement`,
  `destinationVehicle` and `lifMaximum`, every one with `{source, verifiedDate,
  status}`. Gating is at the point of use; `recordStatus` (worst component) is
  display-only.
- **Manitoba.** `full65` retained and re-expressed as `fullUnlockAge: 65`. The
  one-shot `_split` boolean is replaced by `WorkingAccount.unlockedFraction`, so
  50%-at-55 and the balance-at-65 are two sequential entitlements re-evaluated
  each year.
- **PRRIF.** New `AccountType` member; RRIF minimums from creation, no maximum,
  pension-eligible at 65+. Manitoba's unlock destination.
- **Saskatchewan.** Added to `JurisdictionKey` with all three components
  `UNSUPPORTED`; unlocking and LIF maximums are withheld with a disclosure, never
  substituted. The selector shows it as not yet supported.
- **Federal.** Rule record carries `requiresVehicle: "RLIF"`, the 60-day window,
  the 50% cap and its one-time/no-carry-forward nature.
- **Quebec.** Age gate kept: maximum applies under 55 (`APPROXIMATE`), none at
  55+ (`VERIFIED`). No text or test implies "no maximum at any age".
- **Disclosures.** `ProjectionResult.lockedInDisclosures` carries withheld and
  approximate notices.
- **Saved-plan compatibility.** `AccountInput.juris` unchanged; read-time
  migration `_split: true → unlockedFraction`; unsupported jurisdictions load and
  render a withheld-results state instead of throwing.

Tests: `src/lib/planning/lockedin.test.ts` (17 tests) covering unknown-jurisdiction
throw, MB 55→65 sequence, MB PRRIF minimums before 71, SK refusal, QC 54 vs 55+,
ON FSRA table at {55,65,75,85}, jurisdiction-not-residence, complete rule metadata,
and the `_split` migration.

Verification: **178 tests passing**, clean typecheck.

Regression anchors — **all three held, no re-pinning**: Batch 0A single
**$278,614**, Batch 0A couple **$554,616**, Batch 0B accumulation **$2,254,682**.

Status: **Batch 0C implemented; held for review.** No later batch started.


### Jurisdiction verification, 2026-08-21 (Batch 0C follow-up)

Four locked-in records reconciled against tier-1 regulators. No golden anchor
moved (201,470 / 411,408 / 2,176,860 all unchanged).

- **Alberta — promoted to VERIFIED.** Alberta Superintendent of Pensions,
  *Interpretive Guideline #04 — Unlocking of Pension Benefits*
  (https://open.alberta.ca/dataset/623fa691-3296-4bf4-ae01-ebd3cd657f99/resource/74e60c33-cf1c-4d3e-92da-b625a2c1a2b4/download/ig-04-unlocking-of-pension-benefits.pdf).
  Confirms 50% from age 50, one-time, to cash / RRSP / RRIF — our coded values
  were correct. `unlockEntitlement` and `destinationVehicle` are now VERIFIED;
  `lifMaximum` stays APPROXIMATE (no published table). Recorded but not
  modelled: the unlock must occur *as the money moves into* the LIF/LITB, and
  Alberta's small-amount threshold is 20% of YMPE.
- **Nova Scotia — promoted to VERIFIED.** NS Department of Finance, *Form 20*
  (https://novascotia.ca/finance/pensions/docs/pensions-form-20.pdf). 50% at 55
  from a Schedule 4A LIF, one-time with no second chance, invalid after 60 days.
  Added `requiresVehicle: "ScheduleLIF"` and `transferWindowDays: 60`, the same
  shape as Ontario's Schedule 1.1 LIF and the federal RLIF. `lifMaximum` stays
  APPROXIMATE.
- **British Columbia — promoted to VERIFIED as a confirmed absence.** BCFSA,
  *Unlocking pension funds*
  (https://www.bcfsa.ca/public-resources/pensions/unlocking-pension-funds):
  BC legislation does not allow the 50% one-time unlocking provision. Our
  `partialPct: 0` is now positively verified rather than merely unchecked. The
  four permitted circumstances and the two YMPE thresholds (20% = $14,920 under
  65; 40% = $29,840 at 65+) are recorded in `notes`.
- **New Brunswick — WITHDRAWN as UNSUPPORTED.** FCNB, *Pension Transfers and
  Withdrawals*
  (https://fcnb.ca/en/personal-finances/pensions-and-retirement/pension-transfers-and-withdrawals):
  the entitlement is the **lesser of** three times the annual amount or 25% of
  the LIF balance, from a LIF, to a RRIF, with no stated age condition. Our flat
  25%-at-55-to-an-RRSP record **overstated** the entitlement, an error in the
  client's favour. All three components are UNSUPPORTED per the Saskatchewan
  ruling (Erratum 4); nothing is substituted. Queued on the backlog.

Two gating defects fixed in the same pass:

1. **APPROXIMATE unlocking entitlements are now disclosed.** The projection's
   unlock loop only disclosed an APPROXIMATE *destination vehicle*; the
   entitlement — the percentage and minimum age that decide how much money
   moves — raised nothing. §13.2 requires the flag wherever the number is
   displayed, so a parallel, client-actionable disclosure was added.
2. **`lifMaximumFor` reads the component, not the jurisdiction.** It returned
   `juris === "ON" ? "VERIFIED" : "APPROXIMATE"`, making the jurisdiction the
   source of truth in place of the component (§13.2a). It now returns
   `r.lifMaximum.status`; the Ontario-table-versus-formula choice of which
   number to compute is unchanged. A test pins the two together.

Test tightening: the Manitoba projection assertion was a one-sided
`> 0.3` floor that would pass on a 90% unlock. It is now two-sided
(`> 0.30`, `< 0.45`) around the observed 0.369 year-end share — the exact-50%
property is asserted structurally by `maxUnlockPctAtAge(UNLOCK_RULES.MB, 55)`.
(The brief's suggested 0.40–0.60 band does not hold: the PRRIF pays its RRIF
minimum in the unlock year while the locked side compounds, so the year-end
share sits below 0.40. The upper bound is the half that matters and is kept.)

**214 tests passing**, clean typecheck.


## Batch 0A correction — Erratum 5 (transferee pension credit) — implemented 2026-08-21

Verified CRA defect (Form T1032, Step 4 / Note 1): a single scalar
`pensionEligible` cannot express the receiving spouse's independent age test.

- `IncomeComponents.pensionEligible` split into `pensionEligibleAnyAge` (RPP
  lifetime benefits, plus a bridge affirmed as `RPP_LIFETIME`) and
  `pensionEligible65Plus` (RRIF / LIF / PRRIF cash).
- `computeTax` uses `creditBase = anyAge + (age >= 65 ? p65 : 0)` for both the
  federal and provincial pension amounts.
- `householdTax` keeps the transferor's pool at `0.50 × (anyAge + p65)` and
  draws each transfer **proportionally** from the two streams, landing them in
  the transferee's matching streams. Ordinary-income movement unchanged.
- Backward compatibility: the legacy scalar is **kept and accepted**, read as
  `pensionEligibleAnyAge`. No `PlanInputs` change; saved plans unaffected.

Tests: 6 new cases in `pension-eligibility.test.ts` (transferee 64 vs 65,
any-age RPP to a 55-year-old, proportional draw, legacy scalar, single filer).

Verification: **184 tests passing**, clean typecheck.

Anchors: single filer **$278,614 unchanged** (as required). Couple anchor
**$554,616 did NOT move** and was therefore not re-pinned — A holds a $24,000
RPP lifetime pension, so the proportional draw sends far more any-age income to
B than the $2,000 pension amount can absorb, and B's capped credit is unchanged.
The reasoning is recorded in the test comment. Batch 0B accumulation
**$2,254,682 unchanged**.


## Batch 0D — Projection integrity — implemented 2026-08-21

Three sources of projection distortion removed, per the canonical
specification (v1.2 FINAL + Errata 1–5).

### 1. Indexation of statutory amounts (§12)

`taxYears.ts` gains `indexTaxYear()`, `indexationFactor()` and `LATEST_TAX_YEAR`.
`getTaxYear(year, rate)` now derives any year past the last published table by
indexing the **income-tax** amounts it owns — bracket thresholds, the federal
and provincial basic personal amounts, the age amount, provincial pension
amounts and the OAS recovery threshold — at a stated rate. The projection
applies the same factor to the client's own statutory overrides
(`fedBPA`, `provBPA`, `oasThresh`), because those are amounts that index in law.

**Not in scope, and not indexed here:** the **federal pension income amount**,
fixed at $2,000 (see the 0D defect entry below), and the **TFSA/RRSP dollar
limits**. `taxYears.ts` does not own the contribution limits at all —
statutory room accrual lives in `room.ts` (Batch 0B) and is unchanged by 0D.
An earlier draft of this entry listed them; that was wrong.
**Rates are never indexed; only amounts.** Derived tables carry `derivedFrom`
and are labelled APPROXIMATE at the point of use. Published years are returned
untouched. Backwards years never index. The rate is `PlanInputs.indexationRate`
when supplied, otherwise the plan's inflation assumption.

**Still deferred — non-eligible dividends (§6.2 [G]).** The Batch 0D interface
sketch lists a `nonEligDiv` yield, but it is deliberately **not implemented**
and `YieldVector` does not accept one. Taxing non-eligible (CCPC) dividends
needs per-province non-eligible gross-up and dividend tax credit rates that are
not in the verified rules layer, and rating them at eligible-dividend rates
would **understate** tax. The engine therefore models no non-eligible dividend
rather than a wrong one. §6.2 remains an open [G] gap on the correctness
backlog; the review patch of 2026-08-21 confirmed the deferral rather than
closing it.

### 2. Non-registered return decomposition (§6.1, §6.3)

New `nonreg.ts`. `totalReturn = priceReturn + interest + eligDiv + cgDist + roc`.
Distributions now accrue **regardless of the sign of the price return** — the
old code gated all taxable yield on `growth > 0`, handing the client a tax
holiday in every down year. Reinvested distributions raise ACB; return of
capital lowers it with a floor at zero, the excess realized as a capital gain
in that year and disclosed. Legacy `mix` accounts are handled backward
compatibly by resolving yields off the account's *expected* return, so a
positive-return year is numerically unchanged.

Not modelled: non-eligible (CCPC) dividends — remains a [G] gap on the backlog.

### 3. After-tax surplus sweep

After-tax cash above the spending target used to vanish from the balance sheet.
It is now reinvested: TFSA first (through the Batch 0B room ledger, capped at
KNOWN room, never unknown room), remainder to non-registered with full ACB.
Reported per row as `surplusSwept`.

### 4. Auto-strategy label (§7.8)

`runPlan` marks an automatically selected withdrawal order
`autoSelectionStatus: "APPROXIMATE"` with a caveat string, surfaced in the
results panel alongside the indexation and ACB notices.

### Verification

**202 tests passing** (18 new in `projection-integrity.test.ts`), clean typecheck.

### Intentional golden movements

| Fixture | Before | After | Cause |
| --- | --- | --- | --- |
| Single filer (Ontario) | 278,614 | **198,394** | Indexation only. With `indexationRate: 0` the fixture reproduces 278,614 exactly; it sweeps $0 and its non-registered numbers are unchanged. Asserted as a test. |
| Couple | 554,616 | **407,458** | Indexation of the derived tax years. Erratum 5 behaviour unchanged. |
| Accumulation | 2,254,682 | **2,164,651** | Two causes: indexation (down) and the surplus sweep (up). $1,483,280 of surplus over the run is now reinvested and earns taxable distributions. Holding `indexationRate: 0` isolates the sweep at 3,545,773. |

The single-filer move is the pre-0D defect being removed: freezing 2026
brackets for thirty years while income inflates taxed a flat-real retirement
income at a steadily rising effective rate.

### Room-guard test adjustment

Two Batch 0B lump-sum guards measured room consumption as a *balance delta*
between two plans. The surplus sweep also contributes to the TFSA, so the base
plan now consumes the same room and the delta no longer isolates the lump sum.
The guards were re-expressed against the room ledger itself
(`row.roomLedger[].tfsa.contributions` vs available room), which states the
invariant directly. The invariant is unchanged and still enforced.

Status: **Batch 0D implemented; held for review.** No later batch started.

### 5. Federal pension income amount is not indexed (defect fix, 2026-08-21)

`indexTaxYear()` was indexing `fedPenAmt`. The federal pension income amount
(line 31400) is a **fixed $2,000** under ITA s.118(3): unchanged since 2006 and
absent from CRA's indexation-adjustment tables
(https://www.canada.ca/en/revenue-agency/services/tax/individuals/frequently-asked-questions-individuals/adjustment-personal-income-tax-benefit-amounts.html,
verified 2026-08-21 — that pull also corroborates `fedBpaMin: 14829`,
`fedAgeAmt: 9208` and `oasThreshold: 95323` as coded). Over 30 years at 2.1%
the credit base drifted to ~$3,730, overstating the federal pension credit and
**understating** household tax.

`fedPenAmt` now carries through unindexed. **Provincial** pension amounts do
index and `indexProvince()`'s `penAmt: idx(p.penAmt, f)` is unchanged
(Ontario $1,796 for 2026).

| Fixture | Before | After | Move |
| --- | --- | --- | --- |
| Single filer (Ontario) | 198,394 | **201,470** | +1.55% |
| Couple | 407,458 | **411,408** | +0.97% |
| Accumulation | 2,164,651 | **2,176,860** | +0.56% |

All three move upward, all well inside the 3% sanity gate; the accumulation
fixture moves least, as most of its run is pre-retirement. The
`indexationRate: 0` single-filer isolation still reproduces **278,614** exactly.

Tests: 3 new cases in `projection-integrity.test.ts` (pinned `fedPenAmt` at
2060 with the other federal amounts strictly rising, ON `penAmt` still
indexing, published 2026 untouched). **207 tests passing**, clean typecheck.


## Phase 0 review patch — verification gaps closed — 2026-08-21

Independent review found four verification gaps in the Phase-0 exit / Batch-0D
evidence. **No methodology changed, no defect was exposed, and the three
existing golden anchors did not move** (201,470 / 411,408 / 2,176,860).

1. **Flat-real indexation test (required by the 0D contract).** The suite only
   proved indexed lifetime tax < frozen lifetime tax, which a half-right
   indexation rate would also satisfy. Added a direct 30-year invariant test:
   a controlled Alberta fixture (age 45, ordinary income only, no surtax or
   health premium) where nominal income and every statutory amount rise at 2%.
   Real tax is flat to **< 0.05%** across 30 years. The same fixture against
   frozen tables drifts **+32%** and rises monotonically every year, so the
   test demonstrably fails against the pre-0D behaviour.
2. **Down-year end-to-end test.** The old test set returns to 0 and asserted
   lifetime tax > 0 — a flat year, not a loss year, and it never read a
   distribution figure. Replaced with a controlled projection fixture: a single
   non-registered account, explicit 2% interest + 1% eligible-dividend yields,
   and a −20% total return. Asserts in the SAME row that the balance falls by
   far more than the withdrawal AND that `distributionsTaxable` is exactly
   $15,000 with taxable income equal to the interest plus the grossed-up
   dividend. Two companion tests pin that an up year and a down year distribute
   identically while their balances diverge, and that zeroing the yields
   collapses the figure to zero (so the assertions are driven by the yield
   vector reaching the projection, not by another income source).
3. **Locked-in golden fixture (Phase 0 exit criterion 2, §12).** The exit
   criterion requires single, couple, accumulation AND locked-in goldens; only
   three existed. Added `lockedInGoldenFixturePlan()` — a Manitoba client,
   LIRA $400k converting at 55, `unlock: 100` requested and clamped by
   jurisdiction, 37 projected years, funded in every year (no shortfall, never
   LIF-bound). It exercises what a one-year unit test cannot: the 50%
   entitlement at 55, the **balance-at-65 entitlement taken as an increment on
   the same account ten years later**, the clamp, and the PRRIF destination
   forcing RRIF minimums before 71.

   | Locked-in golden | Value |
   |---|---|
   | Lifetime tax | **111,905** |
   | Terminal portfolio | **144,512** |

   The anchor is load-bearing: capping the account at the 55 entitlement alone
   (a one-shot flag, the Batch 0C defect) moves lifetime tax to 103,413. A test
   asserts the two differ and that the capped run is strictly lower.
4. **Changelog accuracy.** Corrected the 0D indexation entry, which wrongly
   listed "TFSA/RRSP dollar limits" among the amounts `getTaxYear` indexes, and
   recorded the continuing §6.2 non-eligible-dividend deferral (both above).

**Suite after the patch: 223 tests passing** (was 214), clean typecheck.


## Batch 0D defect [C] — contributions are a use of cash — 2026-08-21

**Severity [C]: the engine overstated client wealth on every contributing
plan.** Raised by Jeff and recorded in `AGENT-STATUS.md` before the code change.

`applyContribution` added `a.contrib * infFac` to the account balance and to
`contribTotal`, but nothing was subtracted from `fixedCash` and nothing added to
`spendTarget`, while `fixedCash` already held the full `employInc` funding it.
The same dollars counted twice. Before Batch 0D the error was self-cancelling
and invisible — the year-end surplus vanished, implicitly paying for the
contributions. **0D's sweep removed the vanishing without adding the outflow.**

On `accumulationGoldenFixturePlan`, year one: 190,000 of employment income,
29,000 of contributions, an 84,000 spend target, solver at `G = 0`, and the
whole surplus swept — a deposit of `29,000 + surplus` in a year the household
had only `surplus` to spare, repeated across a ~20-year contribution window and
compounded at the equity return.

**Fix.** `contribTotal` is now a term in `spendTarget`, with a comment at the
site recording why (it is exactly the kind of line a later edit would innocently
delete). Only `countAsContribution: true` placements are included — asserted
account contributions and goal saves, both genuine outflows. Registered lump
sums pass `false` (an inflow being allocated, not cash to find) and so does the
sweep, which is what keeps it non-circular. Secondary effect: the draw solver
and `fundingShortfall` now see contributions, so a retiree still contributing
draws to fund it or is flagged.

*Alternative not taken, recorded for review:* subtracting `contribTotal` from
`afterTax` for the surplus only. Identical whenever there is a surplus; differs
only where the household must draw. The `spendTarget` route was chosen so
solver, shortfall flag and sweep stay consistent. Open to being overruled.

| Golden anchor | Before | After |
|---|---|---|
| Accumulation | 2,176,860 | **1,762,590** (−19.0%, downward as predicted) |
| Single filer | 201,470 | **201,470** — unmoved (`contrib: 0` throughout) |
| Couple | 411,408 | **411,408** — unmoved (`contrib: 0` throughout) |

**Tests added** (`projection-integrity.test.ts`, controlled one-year fixtures
with zero returns and zero yields so the cash identity is exact):

1. *Conservation* — total placed into accounts equals `contribTotal +
   surplusSwept` and is `<= grossCash − tax − baseSpend + 0.01`; pre-fix it
   exceeded that by exactly the contribution.
2. *One-for-one displacement* — two plans differing only by a $10,000 TFSA
   contribution: tax identical, `surplusSwept` lower by exactly 10,000, and
   year-end portfolio equal to within a dollar. Pre-fix the contributing plan
   ended 10,000 richer from nowhere. This is the assertion that pins it closed.
3. *Solver awareness* — a retiree whose pension covers spending but not
   spending plus the contribution must draw or report `fundingShortfall`,
   never silently absorb it.

**Suite: 227 tests passing**, clean typecheck. Nothing deployed.


---

## BC correctness pass — stale age amount and wrongly-applied indexation — 2026-08-21

Scoped correction found by independent overnight verification. Unrelated to the
open CPP-survivor `[C]` blocker, which remains open and untouched.

**Sources (tier 1).** Province of British Columbia, *B.C. basic personal income
tax credits* (last updated 2026-04-20); Province of British Columbia, *Personal
income tax rates* (last updated 2026-04-17) / Budget 2026 tax measures.

**Defect 1 — stale BC credit amounts.** `TAX_2026.provinces.BC` carried
`ageAmt: 5691` and `ageThresh: 42580`. The published 2026 figures are **$5,927**
and **$44,119**. Corrected.

**Defect 2 — BC indexation is paused 2027–2030.** Budget 2026 pauses indexation
of BC brackets and non-refundable personal credit amounts for tax years
**2027 through 2030**, resuming **2031**. `indexProvince()` indexed every
province in every derived year, so BC was inflated across four years it should
have been frozen. Indexation is now jurisdiction-aware:

- `ProvinceTax.indexationPause?: { from, to }` records the frozen range.
- New exported `provincialIndexationFactor(p, baseYear, year, rate)` returns `1`
  inside the pause and the ordinary compounded factor otherwise; `indexTaxYear`
  calls it per province instead of applying one federal factor to all of them.
- 2031+ resumes **prospectively from the frozen 2030 (= 2026) amount**, with
  **no catch-up** for the paused years: the exponent counts only unpaused years,
  so 2031 = `base x (1 + r)`, 2032 = `base x (1 + r)^2`. Primary law: **BC Income
  Tax Act s.4.52(2)** (indexed amount = immediately preceding year's amount plus
  that year's CPI adjustment) with **s.4.52(4.25)** (no adjustment 2027–2030),
  current text checked 2026-08-21. The paused-year count is derived from the
  pause range, not hard-coded to four.
- Ontario and Alberta are unaffected; control tests pin that.

**Unchanged.** The BC bracket table, BPA $13,216, pension amount $1,000 and the
12% eligible-dividend credit all match current BC sources.

**Tests added** (`src/lib/planning/taxYears.test.ts`, 9 tests): BC 2026 age
amount/threshold pinned; BC brackets, BPA, age amount, threshold and pension
amount asserted equal to 2026 values in each of 2027, 2028, 2029, 2030; 2031
asserted equal to the base compounded **one** year (and strictly below a
five-year catch-up), 2032 equal to two years;
controls asserting ON still indexes in 2027 and AB in 2028.

**Suite: 256 tests passing**, clean typecheck. Golden anchors are Ontario-based
and all three are **unmoved**: 201,470 / 411,408 / 1,762,590. Nothing deployed.


---

## Alberta constants verification pass — 2026-08-21

Independent verification pass, scoped to Alberta tax data. Unrelated to the open
CPP s.58(2) [C] blocker, which is untouched. All BC corrections, including the
no-catch-up 2031 rule, are preserved.

**Sources (tier 1).** CRA, *TD1AB-WS Worksheet for the 2026 Alberta Personal Tax
Credits Return* (2026 form); CRA, *AB428 Alberta Tax and Credits* (2025);
Alberta.ca, *Personal income tax* ("In 2026, thresholds and credit amounts will
rise by 2%"). Checked 2026-08-21.

**Defect — stale Alberta age amount and threshold.** `TAX_2026.provinces.AB`
carried `ageAmt: 6055` and `ageThresh: 45210`. The 2026 TD1AB worksheet states
the age amount is **$6,345** and the phase-out runs from net income **$47,234**
to $89,534. This also reconciles to the 2025 figures indexed by Alberta's
published 2%: `6,221 x 1.02 = 6,345`, `46,308 x 1.02 = 47,234`. Corrected.

**Defect — stale Alberta pension income amount (corrected in the same-day
follow-up below).** `penAmt: 1685` is the **2024** amount.
- *Indexation behaviour is correct.* Alberta's pension income amount does index:
  the 2024 amount is $1,685 and CRA's 2025 AB428 line 58360 is **$1,719**
  (= `1,685 x 1.02` rounded). Alberta.ca confirms 2026 credit amounts rise 2%.
  The engine's generic indexing of provincial `penAmt` in derived years is
  therefore right for Alberta, and was left alone.
- *The value was two years stale.* At the time of the first pass the 2026 AB428
  was not published, so $1,753 was only a derivation and the constant was left
  at 1,685 with backlog item **AB-1** opened. See the follow-up entry below,
  which located the official 2026 TD1AB and closed AB-1 the same day.

**Tests added** (`src/lib/planning/taxYears.test.ts`, 4 tests): AB 2026 age
amount and threshold pinned; the same two values cross-checked against the 2025
figures indexed at 2%; the AB bracket table, BPA and dividend credit asserted
unchanged; AB asserted to carry no `indexationPause`, with 2027 age amount,
threshold and pension amount all indexing normally.

**Suite: 260 tests passing** (was 256), clean typecheck. Golden anchors are
Ontario-based and all three are **unmoved**: 201,470 / 411,408 / 1,762,590.
CPP-1 [C] remains OPEN, Phase 0 remains unapproved, Phase 1 has not started,
nothing deployed.


---

## Alberta pension income amount — AB-1 closed — 2026-08-21 (follow-up)

Same-day follow-up to the Alberta constants pass above. The tier-1 source that
was missing then is available: **CRA Form TD1AB, *2026 Alberta Personal Tax
Credits Return* (`td1ab-26e.pdf`), line 3** states the Alberta pension income
amount directly — the lesser of **$1,753** or the estimated annual pension.
Checked **2026-08-21**. This is primary CRA evidence for the 2026 form year, not
a derivation.

**Change.** `TAX_2026.provinces.AB.penAmt` **1685 -> 1753**. $1,685 was the 2024
amount. The value is now **VERIFIED**; it is no longer CONST-UNVERIFIED and
backlog **AB-1 is closed**.

**Unchanged.** The indexation *rule* was already verified and is untouched:
Alberta's pension income amount indexes (2024 $1,685 -> 2025 AB428 line 58360
$1,719 -> 2026 $1,753), so provincial `penAmt` still indexes generically with no
Alberta carve-out — derived years now index from the corrected 2026 value.

**Tests** (`taxYears.test.ts`): new assertion pinning `penAmt === 1753` from the
official 2026 TD1AB; the 2%-indexation cross-check extended to the pension amount
(`1,719 x 1.02 = 1,753`); the 2027 normal-indexation check re-based on 1,753.

**Suite: 261 tests passing**, clean typecheck. Golden anchors unmoved:
**201,470 / 411,408 / 1,762,590**. CPP-1 [C] remains OPEN, the BC no-catch-up
2031 rule is preserved, Phase 0 remains unapproved, Phase 1 has not started,
nothing deployed.

## Constants verification — Ontario credits and provincial dividend credits (2026-08-21)

Verification-only pass while **CPP-1 [C] remains OPEN**. **No numeric value
changed**; no golden anchor moved.

- **Ontario — VERIFIED, unchanged.** CRA Form TD1ON, *2026 Ontario Personal Tax
  Credits Return* (`td1on-26e.pdf`): BPA $12,989, age amount $6,342 with the
  phase-out from $47,210 to $89,490, pension income amount $1,796. Matches the
  live values; Ontario's amounts now rest on tier-1 evidence rather than the
  earlier tier-3 corroboration.
- **Dividend tax credits — VERIFIED, unchanged.** ON 10.0% (Ontario.ca,
  *Ontario dividend tax credit*, updated 2026-04-27); BC 12% (Province of BC,
  *B.C. basic personal income tax credits*, 2026 table); AB 8.12% (Alberta
  *Personal Income Tax Act* s.21 as amended by Bill 35, assent 2020-12-09, for
  2021 and subsequent taxation years).
- **BC pension amount — VERIFIED, unchanged** at $1,000, and the BC table marks
  it **not indexed**.
- **BC-2 RESOLVED** — added a per-jurisdiction `penAmtIndexed` flag
  (`ProvinceTax`, default true) so BC's fixed statutory pension credit base
  (BC ITA s.4.32, smaller of $1,000 and eligible pension income) stays at
  exactly $1,000 in every derived year instead of drifting upward from 2031.
  `indexProvince()` carries `penAmt` through unchanged when the flag is false;
  ON and AB still index. Tests pin BC at $1,000 in 2026/2030/2031/2055 and ON/AB
  indexation to 2031; the old drift-documenting test was replaced.
- Source comments added to `TAX_2026.provinces.ON`, `.BC` and `.AB`; spec
  §13.3a gains a verification subsection and the STILL CONST-UNVERIFIED list
  and backlog CR-2 no longer carry the provincial age/pension/dividend items.

Anchors unchanged: **201,470 / 411,408 / 1,762,590**. CPP s.58(2) stays
**OPEN [C]**; Phase 0 is not approved and Phase 1 has not started.

---

## Ontario LIF maximum correction — FSRA PE0196INF Appendix A read unshifted (2026-08-21)

Raised by independent verification against FSRA's **active** guidance PE0196INF,
*LIF and LRIF Maximum Annual Income Payment Amount Table*, **Appendix A**
(re-opened and compared entry by entry, 2026-08-21). Independent of CPP-1 `[C]`.

**Defect.** `ON_LIF_MAX` was not stale data — it was Appendix A **shifted down
one age step and rounded to two decimals**: live[n] equalled FSRA[n+1]
(live 50 = 6.27 vs FSRA 6.23197; 55 = 6.51 vs 6.45234; 65 = 7.38 vs 7.25513;
75 = 9.71 vs 9.33511; 85 = 22.40 vs 19.18515). The shift encodes an unstated
"age as at January 1" convention that the input contract does not support
(`PersonInput.curAge` is simply "current age in whole years" and the projection
uses `curAge + off`), and the canonical spec states the Ontario tests directly
at ages {55, 65, 75, 85} — FSRA's "age attained during year" semantics. The
consequence was that **every** Ontario LIF maximum was overstated. Separately,
`lifMaxFactor` returned 100% from age **89**; Appendix A gives **89 = 51.45631%**
and 100% only at **90**, so the engine emptied an Ontario LIF a year early.

**Fix.**
- `ON_LIF_MAX` replaced with Appendix A verbatim, **five decimals, ages 41–90**,
  keyed **directly** by the projection row age. No `age + 1`, no January-1
  convention introduced.
- `lifMaxFactor`: the `age >= 89` shortcut removed; `age >= 90` returns 100%,
  age 89 returns 51.45631%. Below 41 falls back to the age-41 row.
- `UNLOCK_RULES.ON.lifMaximum` metadata now cites Appendix A with the
  2026-08-21 verification date; status remains `VERIFIED`.
- **Annual-granularity caveat documented** (spec §3.3): with no DOB the engine
  can be one age step conservative in the start year. Not corrected here;
  DOB-aware sub-annual keying is a separate backlog item.

**Tests.** The tests that blessed the shifted values are gone. `lockedin.test.ts`
now pins **all 41 published ages 41–90** through the public `lifMaximumFor("ON", …)`
path, with explicit assertions at 50/55/65/75/85/89/90, the 89→90 boundary,
strict monotonicity, the below-41 fallback and `VERIFIED` status. The
`engine.test.ts` smoke pin moved 7.38 → 7.25513 at age 65.

**Anchors — moved, traced, not blindly re-pinned.**

| Anchor | Before | After | Move |
| --- | --- | --- | --- |
| Single filer (indexed) | 201,470 | **201,184** | −286 (−0.14%) |
| Single filer, `indexationRate: 0` | 278,614 | **279,538** | +924 (+0.33%) |
| Couple | 411,408 | **411,408** | unmoved (no LIF) |
| Accumulation | 1,762,590 | **1,762,590** | unmoved (no LIF) |
| Manitoba locked-in golden | unchanged | unchanged | Manitoba/PRRIF, no ON table |

Causal chain, traced row by row on the single-filer fixture (its `acc_lif` is
cap-bound in **every** year from age 64 to 89): the corrected, lower caps reduce
the permitted draw by roughly $200–230/yr, deferring income and cutting tax by
about $35–90/yr — cumulatively **−$1,130** by age 89. The old table's age-89 row
was 100%, which emptied the LIF at 89; the correct 51.45631% leaves **$11,046**
that is drawn at age 90 under the genuine 100% row, adding **+$844** of tax in
that one year. −1,130 + 844 = **−286**, the whole indexed move. On the
frozen-bracket variant the same two effects are −1,217 and +2,141 = **+924**
(the age-90 catch-up lands in a higher nominal bracket when brackets do not
index). Every dollar of both movements is attributable to this correction.

272 tests pass, clean typecheck. CPP s.58(2) remains **OPEN [C]**; Phase 0 is
not approved, Phase 1 has not started, nothing deployed.

## Engine Batch E1 — deterministic start year, validity gating, CPP s.58 argument

Base commit: `13664e659dc5ebcd7f50386369a85cb5234914e3`. Not deployed, not published.

### PR-1 — deterministic projection start year
`projection()` now accepts `override.startYear`. When supplied, the projection's
calendar year is taken from it and the run is reproducible under any clock. When
omitted, behaviour is exactly as before (`new Date().getFullYear()`), so every
existing caller and every saved plan is unaffected.

Known, correct, out-of-scope clock read: `yearsUntilAge()` in
`src/lib/planning/estimates.ts` calls `new Date()`. That is intake-side only —
it answers "how many years until this person is 65 today". `projection.ts` does
not import `estimates.ts`, so it cannot influence the projection start year. It
was deliberately left unchanged and should not be mistaken for a missed case.

### VALID-1 — machine-readable validity and advice gating
- `RuleStatus` now has a single definition, in `types.ts`. `registered.ts`
  re-exports the type so existing import paths keep working.
- New in `types.ts`: `ComponentStatusEntry`, `ResultValidity`, `ValidityReason`,
  and the pure helpers `worstValidity`, `validityFromComponents`,
  `isAdviceGrade`, `adviceBlockers`.
- `ProjectionRow` carries `validity` and `validityReasons`; validity propagates
  forward once raised. `ProjectionResult` carries `componentStatuses` plus a
  display-only aggregate (`validity`, `validityReasons`).
- Three gates, all reading `componentStatuses` and never the display aggregate:
  1. `runPlan` — automatic ordering is suppressed; the result reports
     `autoSelectionStatus: "WITHHELD"`, `autoSelected: false`,
     `autoSelectionBlockers`, and uses `AUTO_FALLBACK_STRATEGY`, a documented
     computational fallback that carries no recommendation claim.
  2. `compareStrategies` — rows stay in fixed order, `estateDelta` is zeroed and
     `comparisonWithheld` is set.
  3. `buildRecommendations` — projection-derived recommendations are withheld;
     input-only recommendations (TFSA room, high-rate debt) survive, plus an
     explicit withheld notice.

Underlying figures are never suppressed. Only comparative and advisory claims are.

### CPP-1 Defect A — the s.58 own-pension argument
The survivor's own retirement pension passed to `cppSurvivorBenefit` is now the
entitlement inflated by `infFac` and **not** adjusted by `cppFactor()`, and it is
zero before the survivor's own commencement age. The deceased's commencement age
never reaches the calculation. `rawCpp` — the pension actually received — is
untouched. Every row where the survivor branch fires is marked APPROXIMATE with
`CPP_SURVIVOR_REDUCTION_APPROXIMATE`; the s.58 reduction structure itself remains
OPEN as **CPP-5** (the label CPP-1 is retired for this residual) and is neither
implemented nor asserted.

### Survivor golden fixture
`survivorGoldenFixturePlan()` — Ontario couple, A dies at 78, survivor rows
off 8…25, no registered account, fixed withdrawal ordering. Anchor pinned at
**274,815** lifetime tax.

### Anchors — all five unchanged
| Anchor | Value | Moved |
|---|---|---|
| Single filer (indexed) | 201,184 | no |
| Single filer (`indexationRate: 0`) | 279,538 | no |
| Couple | 411,408 | no |
| Accumulation | 1,762,590 | no |
| Manitoba locked-in | 111,905 | no |

Tests: 272 before, 313 after, all passing. Typecheck clean.

## E1 correction batch (2026-08-24)

Four items, nothing else. No engine arithmetic changed.

1. **Survivor component engagement includes a zero result.** The survivor branch
   previously engaged VALID-1 only when the benefit was a positive dollar amount.
   The approximate combined-maximum ceiling `max(0, cppCombinedMax × infFac −
   survOwnCpp)` can clamp the benefit to exactly zero — a result produced by the
   approximation. Engagement is now keyed off the calculation participating
   (`base65 > 0`), and the flag is renamed `survivorRuleEngagedThisRow`. The
   trigger deliberately over-includes (e.g. a survivor under 35, zero by statute);
   over-flagging only ever suppresses advice more often. `cppInc += surv` is still
   guarded by `surv > 0`, which is arithmetically identical to an unguarded add.
2. **C8** in `e1.test.ts` pins the zero-clamp case, deriving the own-pension input
   from the real `cppCombinedMax` constant and asserting the benefit is exactly
   zero before asserting row validity, component engagement and all three gates.
   Confirmed failing against the pre-fix behaviour.
3. **Recommendation gate hole closed.** `buildRecommendations` now withholds when
   `blockers.length > 0` **or** any strategy row carries `comparisonWithheld`,
   since the `strategy` recommendation derives from `strategies`, not from `P`.
   Test **A12**. Suppression body, allowlist and wording unchanged.
4. **Documentation.** The residual reduction-structure and base-cap work is
   **CPP-5** everywhere; the 0C/0D ratification wording now states that
   ratification adopts implemented behaviour as the baseline, certifies nothing as
   complete and closes nothing (R-2, CPP-5 and R-1/L-1 named open); the
   `autoSelectionStatus` comment in `types.ts` now describes both the
   `"APPROXIMATE"` and `"WITHHELD"` cases.

Tests: 313 before, 315 after, all passing. Typecheck clean.

| Anchor | Value | Moved |
|---|---|---|
| Single filer (indexed) | 201,184 | no |
| Single filer (`indexationRate: 0`) | 279,538 | no |
| Couple | 411,408 | no |
| Accumulation | 1,762,590 | no |
| Manitoba locked-in | 111,905 | no |
| Survivor golden | 274,815 | no |


## Engine Batch E2 — R-3 (establishment-year nil minimum) + R-2 (beginning-of-year FMV)

Scope: `src/lib/planning/projection.ts` only, plus the new
`src/lib/planning/e2.test.ts`. No tax, indexation, benefits or room change.

- **R-3** (ITA s.146.3(1)): a fund entered into during the projection year has a
  nil minimum amount for that year. Provenance-based, one exemption per fund;
  the LIF maximum still applies in that year. Ambiguous intake starts are NOT
  exempted and are flagged APPROXIMATE
  (`rrif.establishmentYearAmbiguousStart` / `RRIF_ESTABLISHMENT_DATE_UNKNOWN`).
- **R-2**: the RRIF minimum and the LIF maximum's balance limb are struck on the
  beginning-of-year balance, snapshotted before rollover and unlocks.
- **R2.4** (s.146.3(2)(e.1)): a transfer leaving a fund short of its own minimum
  is UNSUPPORTED and substitutive — the row and everything after it is WITHHELD
  (`rrif.transferRetention` / `RRIF_TRANSFER_RETENTION_NOT_ENFORCED`).

Anchor movements: **PROPOSED — NOT APPROVED.** E2 re-pinned every golden
anchor; the contract forbade that, and the re-pin has been reverted by the E2
verification-repair pass. The assertions of record remain the pre-E2 set
(201,184 / 279,538 / 411,408 / 1,762,590 / 111,905 + terminal 144,512 /
274,815), so those tests fail until each movement is approved. The proposed set
is 202,530 / 281,105 / 406,524 / 1,756,006 / 113,283 (terminal 131,458) /
274,815 (survivor unmoved).

Stage attribution (measured by replaying each commit's engine on the fixtures):

| Anchor | pre-E2 | after Stage 1 (R-3) | after Stage 2 (R-2) |
|---|---|---|---|
| single (indexed) | 201,184 | 201,184 | 202,530 |
| single (frozen brackets) | 279,538 | 279,538 | 281,105 |
| couple | 411,408 | 411,984 | 406,524 |
| accumulation | 1,762,590 | 1,777,271 | 1,756,006 |
| MB locked-in lifetime tax | 111,905 | 113,240 | 113,283 |
| MB locked-in terminal | 144,512 | 131,490 | 131,458 |
| survivor | 274,815 | 274,815 | 274,815 |

## E2 verification repair

- Restored every pre-E2 golden assertion; removed the "E2 re-pin" comments.
- **Transfer-retention provenance fix**: only a fund that was a **LIF** before
  the step-2 unlock can be a transferring RRIF under s.146.3(2)(e.1). A LIRA or
  DCPP is an RRSP-type arrangement, and flagging it produced a false
  infeasible-transfer WITHHELD plan. The accepted source list is exported as
  `UNLOCK_SOURCE_TYPES` and pinned by a test.
- Added R2-6 … R2-12 to `e2.test.ts` (no renumbering of R2-1 … R2-5).

## E2-1 — enforce LIF transfer retention in step 2

- A pre-existing LIF now retains its opening-FMV RRIF minimum before an unlock
  transfer; step 6a pays the retained amount instead of clamping an empty fund.
- Transferor provenance includes an explicit LIF or a LIRA/DCPP proven to have
  established in a prior projection year. A current-year conversion retains
  zero, and an ambiguous already-converted intake account remains excluded.
- A retention-capped transfer advances `unlockedFraction` only by the share
  actually moved, so growth left after the retained minimum is paid remains
  eligible for a later transfer.
- Transfer sufficiency is tested immediately after the transfer, before step-4
  returns. A later market loss does not retroactively engage the retained
  `rrif.transferRetention` UNSUPPORTED/substitutive invariant guard. Its pure
  validator has positive unit coverage, while the enforced production path is
  expected to leave it dormant. The Manitoba
  rounded anchors remain 113,283 lifetime tax and 131,458 terminal portfolio.
  Independent audit is still pending.

## Ontario surtax before the dividend tax credit (issue #79), approved 2026-11-25

- `computeTax` (`src/lib/planning/tax.ts`) now computes the Ontario surtax on
  provincial tax after non-refundable credits and only then deducts the
  dividend tax credit. It used to deduct the credit first, which understated
  the surtax for Ontario filers with eligible dividends. Provinces with an
  empty surtax table (BC, AB) are unaffected.
- Basis: Taxation Act, 2007 (Ontario) s. 5(1) paras 4 to 6, s. 16(2) and
  s. 19.1; CRA Form ON428 (the surtax lines come before the dividend credit
  line); CRA "Information for Residents of Ontario" 2014 (the credit is claimed
  after the surtax from 2014); CRA technical interpretation 2017-0692261M4.
- New regression fixtures ONSD-1 to ONSD-6 in
  `src/lib/planning/benchmark-on-surtax-dtc.test.ts`.
- Owner decision (Jeff, 2026-11-25, recorded on PR #85): methodology approved
  and a re-baseline of the three affected protected anchors authorized, limited
  to this correction and its directly resulting benchmark changes.

Anchor movement, measured on main `744a0c0` before and after this change:

| Anchor | before | after | change |
|---|---|---|---|
| single (indexed) | 202,529.63 | 203,810.55 | +1,280.92 |
| single (frozen brackets) | 281,104.79 | 282,372.96 | +1,268.17 |
| couple | 406,524.26 | 406,524.26 | 0 |
| accumulation | 1,756,006.39 | 1,759,813.23 | +3,806.84 |
| MB locked-in lifetime tax | 113,282.75 | 113,282.75 | 0 |
| MB locked-in terminal | 131,458.03 | 131,458.03 | 0 |
| survivor | 274,814.68 | 274,814.68 | 0 |

Attribution: tax rises in the high-income years that have eligible dividends
(single: 2026-2029, +1,958.42; accumulation: 2026-2045, +5,648.64) and falls
slightly in later years on the smaller portfolio (single: 2030-2036, -677.50;
frozen-bracket single: 2030-2036, -690.25; accumulation: 2046-2071, -1,841.80).
Every yearly tax row of the couple, locked-in and survivor plans is unchanged.

Eight assertions in seven test files restate these anchors and were re-pinned
in the same commit: F0-1 (`phase0-freeze.test.ts`), P0G-11, V2-10, CPP5-9, the
`engine.test.ts` default-plan check, the two `room.test.ts` goldens and the
`projection-integrity.test.ts` section 12 frozen-bracket check. No other
assertion changed.

## CPP survivor age rule after 2018 (issue #78, spec Erratum 6), approved 2026-12-01

- `cppSurvivorBenefit` (`src/lib/planning/benefits.ts`) takes a `payableYear`
  (default `ty.year`). The under-35 exclusion and the 1/120-per-month reduction
  for ages 35–44 now apply only when `payableYear <= 2018`
  (`CPP_SURVIVOR_LEGACY_AGE_RULE_LAST_YEAR`). `projection.ts` passes the
  projection calendar year, so every projected year uses the post-2018 rule:
  flat rate plus 37.5% for any survivor under 65.
- Basis: Canada Pension Plan s.44(1)(d)(ii) and s.58(1)(a.1), enacted by the
  Budget Implementation Act, 2018, No. 1 (S.C. 2018, c. 12, ss. 372 and 383).
  The boundary is the month of payment, not the date of death. Read on
  2026-11-13 and re-read independently on 2026-11-25 (Justice Laws
  consolidation current to 2026-10-29).
- Specification: §4.4 amended as Erratum 6 in the same commit, with the
  source-table row and the tests line. The amendment covers s.58(1) only.
- Not changed: the 60% rule at 65 and over, the survivor maximums, and the
  combined-benefit ceiling. The s.58(2) combined retirement + survivor
  calculation is still OPEN [C].
- Owner decision (Jeff, 2026-12-01): methodology approved and the specification
  amendment approved for the canonical specification.

Evidence, measured on main `18781ce` before and after this change:

- All seven protected anchors are bit-identical, and every field of all 206
  yearly rows across the protected runs is unchanged. No re-baseline. Only the
  survivor fixture models a death, and that survivor is 76.
- Survivor function compared on 8,424 cases: all 5,508 cases at age 45 and over
  are identical at every level of the survivor's own CPP; 1,899 cases at ages
  18–44 changed, none downward, and each now equals the same case at age 50.
- Example, 2026 dollars, deceased's age-65 CPP of 9,000 and no CPP of the
  survivor's own: age 35 or under 0 -> 6,233.04; age 40 3,116.52 -> 6,233.04;
  age 44 5,609.74 -> 6,233.04; ages 45 to 64 unchanged at 6,233.04.

Tests: `benefits.test.ts` and `engine.test.ts` (post-2018 invariants and the
2018/2019 boundary), `cpp-survivor-post2018.contract.test.ts` and
`cpp-survivor-young-couple.projection.test.ts`. Forcing the old rule for every
year fails 22 of them. The historical note in the E1 entry above ("a survivor
under 35, zero by statute") describes the rule as it was coded then.

## CPP s.58(2) supported component calculation (issue #98, spec Amendment CPP-5), ratified 2026-12-02

- `cppCombinedSurvivorPension` and the production adapter
  `cppS58SurvivorForYear` (`src/lib/planning/benefits.ts`) compute the
  survivor's pension component by component under Canada Pension Plan
  s.58(2)(c) (65 and over) and s.58(2)(a) (under 65), read with s.46(1),
  s.45(2) and the s.42(1) Maximum Pensionable Earnings Average. `projection()`
  uses the result only when both spouses carry an explicit
  `PersonInput.cppComponents` record and the case is supported.
- Every other case runs the legacy `cppSurvivorBenefit` calculation exactly as
  before and reports a named reason on `row.cppSurvivorS58`: a missing, invalid
  or inconsistent record, an own pension not yet payable, an own pension
  started before 65 (s.46(5)), QC (QPP), a ceiling year before published rules
  data, s.58(2)(b) or (d), and negative ceiling room.
- Rules data (`src/lib/planning/taxYears.ts`, additions only): published YMPE
  2022 to 2027 (CRA; 2027 is 76,700) and `cppMpea()`. 2026 MPEA 69,180, 2027
  MPEA 71,540 (annual base ceiling 17,885). A YMPE that has not been published
  is projected at the plan inflation rate before the five values are averaged;
  a published figure always takes precedence.
- Every component result carries its limitations (international agreement not
  assessed, post-retirement disability benefit not modelled, future values
  projected at plan inflation), reported on the row with the year.
- Status: `cpp.survivorS58Components` is **APPROXIMATE** and
  `cpp.survivorS58Fallback` is **UNSUPPORTED**; both block advice and automatic
  selection. No existing registry entry changed. Ratification does not lift
  either gate.
- Specification: §4.4 amended, two rules-data records added to §13.2 and three
  source rows to §13.3, as set out in
  `docs/PROPOSAL-CPP-5-S58-2-SPEC-AMENDMENT.md`, with the revision-history row
  "Amendment CPP-5", in the same commit.
- Owner decision (Jeff, 2026-12-02): supported calculation and specification
  amendment ratified, with the 2027 YMPE added, plan inflation accepted as a
  disclosed planning approximation, unsupported circumstances stated as
  limitations, and APPROXIMATE status and every advice gate preserved.

Not changed, and still open:

- All seven protected anchors, every golden anchor and every VERIFIED flag. A
  plan without component records produces the same projection as before.
- **CPP-5 stays OPEN [C]** for the legacy rule, which still governs every plan
  without component records. This entry completes the supported calculation,
  not the CPP survivor methodology.
- Remaining statutory coverage gaps (s.46(5), s.58(2)(b) and (d), negative
  ceiling room, ceiling years before 2026, statutory payment rounding, and a
  confirmed numeric case for VERIFIED): issue #125.
- User-facing inputs and the `draft.ts` pass-through: issue #124. Until that
  lands, no application screen collects the component records.

Tests: `cpp-s58-2.test.ts` (F1 to F5, the under-65 binding-ceiling fixtures and
the fractional-cent fixtures, each derived by hand from the statute) and
`cpp-s58-2.projection.test.ts` (deferrer, start in the year of death, binding
ceiling, crossing 65, every fallback including the early starter, indexed
and indexation-off modes, and unchanged plans without the record). Evidence:
`docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md`.

---

## Issue #129: Employee CPP, CPP2 and EI premiums (specification Amendment PAY-1)

- Rules data (`taxYears.ts`, additions only): `CPP_YAMPE_PUBLISHED`, the
  statutory CPP rates and basic exemption, `EI_EMPLOYEE_PUBLISHED` (outside
  Quebec) and `getPayrollPremiumYear` with derived years. `CPP_YMPE_PUBLISHED`
  is reused.
- `employeePayrollPremiums` (`tax.ts`). `computeTax` takes premiums only as the
  explicit `IncomeComponents.payroll` input; without it, the result is unchanged.
- Projection: premiums withheld from cash, `payrollPremiums` and
  `payrollPremiumEntries` on employment rows, `payrollDisclosures` on the
  result, and new components `payroll.employeePremiumsOntario` (VERIFIED,
  after independent verification) and `payroll.employeePremiumsPartYear`
  (APPROXIMATE).
  `payroll.employeePremiums` (UNSUPPORTED) now engages only for unsupported
  cases.
- Anchor changes, authorized by the owner on 2026-12-07 for these two anchors
  only and applied with their exact restatements:
  - couple 406,524.26 → 405,474.42 (−1,049.84);
  - accumulation 1,759,813.23 → 1,599,948.23 (−159,865.00).
  The other five F0-1 values are bit-identical. Reconciliation is in
  `docs/PAYROLL-PREMIUMS-129-EVIDENCE.md` §9.
- Independent verification (2026-12-07, a verifier other than the implementing
  session): parameters, 2,112 premium cases, complete 2026 tax at seven incomes
  and the first year of both re-baselined plans all agree with the engine
  (evidence §11). It added one disclosed limitation: the Canada employment
  amount is not modelled.
- Order of deductions (raised by the independent Codex review): the enhanced
  CPP deduction is taken before the year's RRSP claim, so no RRSP deduction is
  claimed against income that deduction already removes (test PAY-20). No
  anchor moves.
- Canonical specification: Amendment PAY-1 (section 1.16, three rules-data
  records, eight source rows).

---

## Issue #101: B.C. and Ontario low-income tax reductions (specification Amendment CR-1)

- Rules data (`taxYears.ts`): the `LowIncomeTaxReduction` type with two kinds,
  `ProvinceTax.lowIncomeReduction`, and the 2026 records. B.C.: $690, $25,570,
  3.56% (B.C. *Income Tax Act* s.4.301). Ontario: basic reduction $300 and $554
  per dependant (*Taxation Act, 2007* s.20). Derived years index each dollar
  amount with the province's own factor, the B.C. pause included.
- `computeTax` (`tax.ts`) applies the reduction for every person after the
  surtax and the dividend tax credit and before the Ontario Health Premium,
  floored at zero. No dependant is counted. The opt-in setting of the first
  draft was removed by the owner's decision of 2026-12-09; `types.ts` is
  unchanged.
- Anchor changes, authorized for preparation by the owner on 2026-12-09 and
  applied with their exact restatements:
  - default plan lifetime tax 203,810.55 → 197,944.12 (−5,866.43);
  - locked-in lifetime tax 113,282.75 → 112,990.40 (−292.35);
  - locked-in final portfolio 131,458.03 → 134,537.31 (+3,079.28);
  - survivor lifetime tax 274,814.68 → 273,943.40 (−871.28).
  The other three F0-1 values are bit-identical. The year-by-year
  reconciliation is in `docs/CR-1-LOW-INCOME-REDUCTION-101-EVIDENCE.md` §5.
- Three B.C. hand-derived benchmarks at 40,000 fall by the hand-derived
  reduction of 176.292 (1,167.992 → 991.700; 1,139.992 → 963.700; 1,111.992 →
  935.700). Three behaviour checks that relied on Ontario tax being positive at
  a low income were restated (evidence §6).
- The reported marginal rate inside a reduction band is now the real one
  (evidence §7). No tax figure in the couple or accumulation plan moves.
- Independent verification (2026-12-09, a verifier other than the implementing
  session): a second calculation at 69,264 combinations of province, year, age
  and income agrees with the engine; with the two records removed the engine
  returns every frozen value and every row of main (evidence §11).
- Limitation: dependants are not modelled, so the Ontario dependant amounts
  and the s.20(2) higher-income-spouse rule are not applied. The affected
  household is to be gated by the dependants input of issue #151, answered
  for every consumer plan by issue #160 (both open). No component-status
  registry entry changes.
- Canonical specification: Amendment CR-1 (section 1.17, two rules-data
  records, three source rows, the §13.3a gap resolved and its payroll figures
  corrected).

## Issue #131: Evaluation core, first-year surplus and debt allocations (specification Amendment OPT-1, awaiting ratification)

- `cashflowView` (`levers.ts`): the first-year surplus deducts the year's debt
  payments (`debtPayments`, new field). Evidence plan: 24,647 → 1,847.
  `PlanLevers.tsx`: the surplus caption names debt payments when there are any.
- `types.ts`: optional `LiabilityInput` terms (`kind`, `minPayment`,
  `rateType`, `prepaymentAllowance`, `interestDeductible`, `renewalDate`);
  `ProjectionOverride.extraDebtPayments`; registry flag
  `canReverseComparison`; component `debt.interestDeductibility`
  (UNSUPPORTED).
- `projection.ts`: applies extra debt payments after the scheduled payment,
  and engages `debt.interestDeductibility` when a run is asked to make one
  on a debt not stated as non-deductible; no-op without them. `scenario.ts`:
  `ScenarioPatch.extraDebtPayments`.
- New `src/lib/planning/optimize/`: `evaluateAction`, `classifyBasis`,
  `orderEvaluations` (one mapping table, `PRIORITY_MEASURES`; shared
  positions for ties), `debtAllocations` (sensitivity sizes defined once in
  `DEFAULT_SENSITIVITY`, configurable and stated in each report; a
  withheld allocation carries no calculated effect; the reserve applies
  whatever the basis; unanswerable requests are refused whole),
  `debtSchedule`, `debtFreeTimeline`.
- Anchors: unchanged (all seven F0-1 values, F0-2 to F0-4, every VERIFIED
  flag). Rows and summaries of the frozen plans are byte-identical to main.
- Canonical specification: §9.8 (Amendment OPT-1), awaiting ratification.
  Evidence: `docs/OPTIMIZE-131-EVIDENCE.md`.

---

## Issue #149: Workplace pension contributions (specification Amendment PEN-1, awaiting ratification)

- Inputs (`types.ts`, all optional): `PersonInput.pensionContribution`,
  `AccountInput.employerContrib` and `employerContribEnd`;
  `IncomeComponents.rppDeduction`; `PENSION_CONTRIBUTION_LIMITATIONS`;
  `PensionContributionRowEntry`; row fields `pensionContributions` and
  `pensionContributionEntries`; result field `pensionContributionDisclosures`.
- `computeTax` (`tax.ts`): deducts `rppDeduction` in computing income ahead of
  the RRSP and enhanced CPP deductions; without it the original expressions
  run unchanged.
- Projection: member contribution withheld from pay in working years (indexed,
  never more than pay); DCPP `contrib` deductible as the member's own
  contribution (methodology change); employer contribution added to a DCPP
  outside household cash and tax, refused elsewhere; the RRSP claim is
  measured after the pension deduction; new UNSUPPORTED components
  `pension.memberContributionUnrecorded`,
  `pension.employerContributionRefused`,
  `pension.contributionNotSupportedByPay` and
  `pension.contributionAfterConversion` (the last can reverse a comparison).
  A DCPP `contrib` is made only while the plan's member is alive and has
  employment income and the account is in its accumulation stage (before its
  conversion age); in any other year nothing is taken from household cash.
  The employer contribution stops at the same ends. A contribution the
  recorded pay does not support before retirement is refused; the member's
  two contribution inputs together are limited to the year's employment
  income; a contribution entered past the conversion age while pay continues
  is not applied and withholds advice.
- `draft.ts` passes `pensionContribution` through only when present;
  `summary.ts` surfaces `pensionContributions` and the disclosures.
- Anchors: unchanged (all seven F0-1 values, F0-2 to F0-4, every VERIFIED
  flag). Rows and results of the twelve shared fixture plans are
  bit-identical to main apart from the four new, never-engaged registry
  entries (evidence §8, §13 and §14).
- Tests: `pension-contributions.test.ts` (30 tests). One existing
  non-protected expectation outside the permitted files is corrected, with
  the owner's approval of 2026-12-10 (backlog PEN-1).
- Canonical specification: §1.18 (Amendment PEN-1), awaiting ratification.
  Evidence: `docs/PENSION-CONTRIBUTIONS-149-EVIDENCE.md`.
