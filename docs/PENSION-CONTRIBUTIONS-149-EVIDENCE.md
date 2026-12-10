# Issue #149: Member and employer contributions to workplace pension plans, primary-source evidence

Status: **implemented by the implementing session on 2026-12-09 (Toronto
time). The first candidate was independently verified the same day (section
13). The verifier then wrote corrections, so the corrected candidate was
reviewed again on 2026-12-11 by a separate agent that wrote none of it
(section 14).** Issue #149 requires a verifier other than the
implementing session to re-derive the deduction and its place among the
deductions, the unchanged premiums, the first-year tax and after-tax cash of a
defined-benefit member and of a defined-contribution member with an employer
contribution, and every limitation, before the packet goes to the owner. The
specification text (§1.18, Amendment PEN-1) takes effect only through the
owner's exact-SHA authorization of the head that carries it.

Statutes were read as raw HTML from Justice Laws and reduced to text. CRA HTML
pages were read through a text-extraction fetch, because direct downloads from
canada.ca failed in this environment. Form ON428 (2025) and Form TD1ON (2026)
were read as `pdftotext` output from the CRA PDFs. No figure or rule below
comes from memory, from the issue text or from a secondary site.

## 1. Sources and dates read

| # | Source | Address | Currency shown | Read |
|---|---|---|---|---|
| S1 | Income Tax Act s.147.2 | https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-147.2.html | "Act current to 2026-11-12 and last amended on 2026-06-18" | 2026-12-10 |
| S2 | Income Tax Act s.8 | https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-8.html | same | 2026-12-10 |
| S3 | Income Tax Act s.6 | https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-6.html | same | 2026-12-10 |
| S4 | CRA, "Line 20700 – Registered pension plan (RPP) deduction" | https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-20700-registered-pension-plan-rpp-deduction.html | Page details 2026-01-20 | 2026-12-10 |
| S5 | Canada Pension Plan s.12 | https://laws-lois.justice.gc.ca/eng/acts/C-8/section-12.html | "Act current to 2026-11-12 and last amended on 2026-10-31" | 2026-12-10 |
| S6 | Insurable Earnings and Collection of Premiums Regulations (SOR/97-33) s.2 | https://laws-lois.justice.gc.ca/eng/regulations/SOR-97-33/section-2.html | "current to 2026-11-12 and last amended on 2018-04-04" | 2026-12-10 |
| S7 | CRA, T4127 Payroll Deductions Formulas, 124th edition, effective January 1, 2027. The independent reviewer read the 122nd edition, effective January 1, 2026, on 2026-12-11: the same formula | https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4127-payroll-deductions-formulas/t4127-jan/t4127-jan-payroll-deductions-formulas-computer-programs.html | Edition of 2027-01-01 | 2026-12-10 |
| S8 | CRA, "Contributions to savings and pension plans" (employer benefits chart) | https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/benefits-allowances/benefits-allowances-chart/saving-pensions.html | Page details 2025-06-06 | 2026-12-10 |
| S9 | CRA, Form ON428 Ontario Tax 2025 (5006-C E (25)) | https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-c/5006-c-25e.pdf | Form year 2025 (latest published) | 2026-12-10 |
| S10 | CRA, "Adjustment of personal income tax and benefit amounts" | https://www.canada.ca/en/revenue-agency/services/tax/individuals/frequently-asked-questions-individuals/adjustment-personal-income-tax-benefit-amounts.html | Page details 2026-11-26 | 2026-12-10 |
| S11 | CRA, Form TD1ON 2026 Ontario Personal Tax Credits Return | https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/td1on/td1on-26e.pdf | 2026 | 2026-12-10 |

CRA's archived Employers' Guide T4001 (Rev. 25) was also opened. It is marked
"We have archived this page and will not be updating it", and its RPP section
was not in the retrieved text, so it is not relied on. The current employer
position is taken from S7 and S8 together with the statutes S5 and S6.

## 2. The member's contribution is deductible (item 1, item 3)

**S1, ITA s.147.2(4)**, marginal note "Amount of employee's pension
contributions deductible":

> (4) There may be deducted in computing the income of an individual for a
> taxation year ending after 1990 an amount equal to the total of
> (a) the total of all amounts each of which is a contribution (other than a
> prescribed contribution) made by the individual in the year (i) to a
> registered pension plan that is in respect of a period after 1989 or that is
> a prescribed eligible contribution, to the extent that the contribution was
> made in accordance with the plan as registered, or (ii) under subsection
> 147.1(20); …

Paragraphs (b) and (c) (service before 1990) are not modelled.

**S2, ITA s.8(1)** opening words and paragraph (m), marginal note "Employee's
registered pension plan contributions":

> 8 (1) In computing a taxpayer's income for a taxation year from an office or
> employment, there may be deducted such of the following amounts as are
> wholly applicable to that source …
> (m) the amount in respect of contributions to registered pension plans that,
> by reason of subsection 147.2(4), is deductible in computing the taxpayer's
> income for the year;

**S4, CRA line 20700** (page details 2026-01-20): you "can deduct the total of
all amounts from box 20 of your T4 slips", and box 032 of T4A slips and union
or RPP receipts. Guide T4040 is needed for a limit only where a person
contributed "more than $3,500" with a past-service amount for service before
1990, or has an undeducted pre-1990 amount from a previous year.

**Where the deduction sits.** Section 8 is a deduction in computing income
from an office or employment (Division B, subdivision a). The RRSP deduction
(s.60(i) through s.146(5)) and the enhanced CPP deduction (s.60(e.1), quoted
in `docs/PAYROLL-PREMIUMS-129-EVIDENCE.md` §4) are subdivision e deductions,
taken in computing net income after the source incomes. The pension deduction
is therefore taken first. On the return it is line 20700, before line 20800
(RRSP) and line 22215 (enhanced CPP), and all three come before net income
(line 23600).

**Engine** (`computeTax`, `tax.ts`): when `IncomeComponents.rppDeduction` is
above zero,
`taxable = max(0, gross − rppDeduction − rrspDeduction − enhancedCppDeduction)`
and net income equals it. Every phase-out (the age amount, the basic personal
amount), the OAS recovery tax and the Ontario Health Premium are measured on
it, as for the deductions before it. Without the input, the original
expressions run unchanged. In `projection.ts` the year's RRSP claim is
measured against fixed ordinary income less the enhanced CPP deduction and the
pension deduction, the order issue #129 set for the CPP deduction.

**Net income follows.** Fixture PEN-4 crosses both age-amount thresholds and
PEN-5 crosses the OAS recovery threshold because of the deduction.

## 3. Ontario follows the federal deduction (item 1)

**S9, Form ON428 (2025), Part A, line 1:**

> Part A – Ontario tax on taxable income
> Enter your taxable income from line 26000 of your return.

Ontario tax therefore starts from federal taxable income, after line 20700.
The Ontario age amount uses net income (Worksheet ON428), which also follows.
The 2026 form is not yet published.

## 4. The employer's contribution is not income (item 1, item 2)

**S3, ITA s.6(1)(a)**:

> 6 (1) There shall be included in computing the income of a taxpayer for a
> taxation year as income from an office or employment such of the following
> amounts as are applicable
> (a) the value of board, lodging and other benefits of any kind whatever
> received or enjoyed by the taxpayer … in the year in respect of, in the
> course of, or by virtue of the taxpayer's office or employment, except any
> benefit
> (i) derived from the contributions of the taxpayer's employer to or under a
> deferred profit sharing plan, … a pooled registered pension plan, … a
> registered pension plan or a supplementary unemployment benefit plan, …

The belief in the issue (s.6(1)(a)(i)) is confirmed.

**S8, CRA employer chart** (page details 2025-06-06): "Registered pension plan
(RPP)" is listed under "You make contributions", where the contributions are
"**not** considered a taxable benefit". "Registered retirement savings plan
(RRSP) and Registered retirement income fund (RRIF)" contributions are listed
as taxable; CPP is withheld ("Box 26 - CPP/QPP pensionable earnings"); EI is
withheld only when the employee can withdraw the money (a cash benefit).

**Decision on a group RRSP (item 2).** An employer's contribution to a group
RRSP is employment income to the member, pensionable, sometimes insurable, and
deductible by the member only within RRSP room. Modelling it would need a
taxable benefit, a premium change and an RRSP-room path the engine does not
have. It is **refused** with a named reason
(`pension.employerContributionRefused`, `EMPLOYER_CONTRIBUTION_ACCOUNT_NOT_SUPPORTED`)
and not applied. It is never treated as a pension contribution. **Only a DCPP
accepts an employer contribution.**

## 5. Premiums are unchanged by a pension contribution (item 1)

**S5, CPP Act s.12(1)**:

> 12 (1) The amount of the contributory salary and wages of a person for a
> year is the person's income for the year from pensionable employment,
> computed in accordance with the Income Tax Act, plus any deductions for the
> year made in computing that income otherwise than under paragraph 8(1)(c) of
> that Act, …

The s.8(1)(m) deduction is "otherwise than under paragraph 8(1)(c)", so it is
added back: the member's contribution does not reduce contributory earnings.

**S6, Insurable Earnings and Collection of Premiums Regulations s.2(1)**: the
total earnings from insurable employment are "(a) the total of all amounts,
whether wholly or partly pecuniary, received or enjoyed by the insured person
that are paid to the person by the person's employer in respect of that
employment". The member's contribution is part of pay before it is withheld,
so it stays insurable. **s.2(3)(a.1)**: earnings do not include "any amount
excluded as income under paragraph 6(1)(a) or (b) … of the Income Tax Act", so
an employer's RPP contribution is not insurable.

**S7, T4127 (124th edition)**, Table 3.1: F is "Payroll deductions for the pay
period for employee contributions to a registered pension plan (RPP)"; PI is
"Pensionable earnings for the pay period, or the gross income plus any taxable
benefits for the pay period"; IE is "Insurable earnings for the pay period,
including insurable taxable benefits, bonuses, and retroactive pay increases";
Step 1: "A = Annual taxable income = [P × (I – F – F2 – F5A – U1 )] – HD – F1".
F reduces income for tax only.

**Engine:** premiums are computed on `employInc` before the contribution, as
before. An employer contribution creates no premium. Test PEN-6 shows the
premium entries are identical with and without a contribution.

## 6. Inputs (item 2) and cash (item 4)

* `PersonInput.pensionContribution?: number | null`: today's dollars, paid in
  each year the person is alive and has employment income, multiplied by the
  same inflation factor as `employ`. Limited to that year's employment income,
  with a disclosure. `null` or absent: unknown. Zero: none.
* `AccountInput.employerContrib?: number | null` and
  `employerContribEnd?: number | null`: today's dollars, indexed the same way,
  paid in each year the owner is alive and has employment income, up to the end
  age (0 or absent: no end). Employer contributions stop with employment
  because they are made in respect of employment; this is stated as a rule of
  the engine, not a statutory rule.
* Cash: `pensionContribution` is subtracted from the person's fixed cash, as
  premiums are, and shown as `pensionContributions` on the row. A DCPP
  `contrib` keeps flowing through `contribTotal` and the spending target, as
  before. The employer contribution is added to the DCPP balance only.
* `draft.ts` passes `pensionContribution` through only when present, so a
  draft saved before the field normalizes to the same inputs.

## 7. Existing DCPP `contrib` (item 5): methodology change

The engine has always taken `contrib` on a DCPP account from the household's
own cash, through `contribTotal`. It is therefore the member's own
contribution, made in accordance with the plan, and deductible under
s.147.2(4)(a) in the year it is made. It is now included in
`IncomeComponents.rppDeduction` for the plan's member. It is made, and so
deducted, only in a year in which that member is alive and has employment
income; in any other year nothing is taken from household cash (section 13,
third correction).

Fixtures and expectations this changes:

* **Protected and shared fixtures:** none. None of the twelve shared fixture
  plans (`fixtures.ts`, `phase0-freeze.fixtures.ts`) has a DCPP account (§8).
* **Existing tests:** one expectation changes result.
  `src/lib/planning/profile/profile.test.ts`, test "a contribution flow blocks
  for every account type but an RRSP, a TFSA and non-registered money", line
  2314, asserts
  `firstYearTax("DC_PENSION") > firstYearTax("GROUP_RRSP") + 500`, with the
  comment "Why a pension account blocks: the engine gives the member no
  deduction". It documents the defect this item corrects. Its values are now
  DC 12,869.23 and group RRSP 13,533.08, so it failed on the first candidate.
  The file is under `src/lib/planning/profile/`, which issue #149 excludes
  from scope. In this candidate the expectation is replaced by one that
  asserts the deduction (the same pay with the flow into a DC pension is
  taxed at least 500 less than without the flow), and the mapping's blocking
  assertion beside it is untouched. The edit is identified in the pull
  request for the owner's approval, because without it the suite cannot pass. No
  other existing test changes.

## 8. Plans without the new inputs (criterion 3) and the protected totals

A script run outside the suite (`bun`, start year 2026) computed `projection()`
and `runPlan()` for each of the twelve shared fixture plans on `origin/main`
(`fa63bf9`) and on this branch, and hashed (a) every row and (b) the whole
result with the new registry entries removed. All 24 pairs of hashes are
identical. No plan engages a new component. The full result differs only
by the new `componentStatuses` entries (two at the time of this run, three
since the third correction of section 13), each `engaged: false`, exactly as
when issues #129 and #131 added components.

| Plan | Rows hash (projection) | Employment with DB pension | DCPP |
|---|---|---|---|
| regression / frozenRegression | 08ce2ee94c168eaa | no | no |
| couple / frozenCouple | 57409f20c6f57d7e | no (A pension, B employment) | no |
| accumulation / frozenAccumulation | 61e7bea3b26b9a46 | no | no |
| lockedIn / frozenLockedIn | a038d13eb973fa88 | no | no |
| survivor / frozenSurvivor | 782184a0de09ffac | no | no |
| retentionLoss | 1cc322dc79162f79 | no | no |
| goalDivergence | 92ab6f2f4789deec | no | no |

So no frozen value, golden or anchor value, hand-derived benchmark, VERIFIED
flag or frozen assertion changes. The Phase 0 freeze, p0-2, p0-4 and p0-gate
tests pass unchanged. Test PEN-16 guards the dormancy of the new paths for the
five fixture builders.

## 9. Plans that do not say (item 6)

`pension.memberContributionUnrecorded` (UNSUPPORTED, non-substitutive, reason
`PENSION_CONTRIBUTION_NOT_RECORDED`) is engaged for a year in which a living
person has employment income, `pen.amt` above zero, and `pensionContribution`
`null`, absent or not finite. Nothing is deducted. A named disclosure is
added. An explicit zero engages nothing (tests PEN-13, PEN-14, PEN-15).

Existing test plans that engage it (found by instrumenting the engagement and
running the whole suite; none of these tests asserts advice, so all still
pass):

* `src/lib/planning/p0-2.test.ts`, P02-5 to P02-8: a person with employment
  50,000 and a defined-benefit pension.
* `src/lib/planning/room.test.ts`, "discloses a modelled $0 pension adjustment
  for a plan member who did not supply one": the accumulation fixture with
  person B given a pension of 18,000.
* `src/lib/planning/profile/profile.test.ts`: profiles with a
  defined-benefit plan and employment, mapped and run (lines 2053, 3263,
  3275, 3324, 3326). The profile mapping already blocks these plans (#130).

None of the twelve shared fixture plans engages it.

## 10. RRSP room (item 7)

Unchanged. The pension adjustment stays the entered `PersonInput.pensionAdjustment`.
From `room.ts` (`openYear`): in the plan-start year the entered room is used
as is. In each later year the new room is
`max(0, min(18% × previous year's earned income, the RRSP dollar limit) − pa)`,
where `pa` is the same entered pension adjustment, not indexed, or zero when
none was entered (then disclosed as "Pension adjustment is unknown and
modelled as $0", and the room status is APPROXIMATE for a pension member).
The pension adjustment of later years is therefore not derived from the
contributions, and RRSP room in later years may be misstated for a member.
This is the fourth limitation carried with every result (§11).

## 11. Limitations carried with the result (item 8)

`PENSION_CONTRIBUTION_LIMITATIONS` (`types.ts`), added to
`pensionContributionDisclosures` and the summary's `methodDisclosures` for
every result that deducts a member contribution:

1. One contribution amount is used for all of a member's pay: plans that
   charge a lower rate up to the CPP earnings ceiling (YMPE) and a higher rate
   above it must be entered as the total contribution.
2. Past-service purchases and additional voluntary contributions are not
   modelled; only the contribution entered is deducted.
3. Contribution holidays are not modelled: the entered contribution is assumed
   to be paid in every year the member has employment income.
4. The pension adjustment is an entered fact and is not derived from the
   contributions; later-year RRSP room may be misstated (§10).
5. No statutory or plan limit is applied to pension contributions: the money
   purchase limit, the limit of 18% of compensation and the plan's own terms
   are not checked. A contribution is limited only to the year's employment
   income (issue #233).

Further limitations stated in §1.18 but not carried on each result: only
Form ON428 was read, not the B.C. or Alberta forms; service before 1990
(s.147.2(4)(b), (c)) is not modelled; an employer contribution to a group RRSP
is refused, not modelled.

## 12. Hand-derived fixtures (2026, Ontario)

2026 figures used: federal 14% to 58,523 then 20.5% (S10; the 14% lowest rate
as confirmed in the issue #129 verification record), basic personal amount
16,452 below 181,440, age amount 9,208 reduced by 15% of net income over
46,432, OAS recovery threshold 95,323 (S10). Ontario 5.05% and 9.15% (S9
rates) with the 2026 first bracket 53,891 (rules data verified in issue #129's
reconciliation; S9 shows 52,886 for 2025, and 52,886 × 1.019 = 53,890.8),
basic personal amount 12,989 and age amount 6,342 above 47,210 (S11), surtax
from 5,818, tax reduction basic amount 300 (issue #101 evidence), Ontario
Health Premium schedule. Premiums as in `docs/PAYROLL-PREMIUMS-129-EVIDENCE.md`
§2.

### PEN-1 Defined-benefit member, 80,000, contribution 6,000 (complete first-year reconciliation, criterion 2)

| Step | Amount |
|---|---|
| Premiums: base / first / second / EI (on gross pay, §5) | 3,519.45 / 711.00 / 216.00 / 1,123.07 |
| Premiums withheld | 5,569.52 |
| Pension deduction (s.147.2(4), s.8(1)(m)) | 6,000.00 |
| Enhanced CPP deduction (s.60(e.1)) 711 + 216 | 927.00 |
| Taxable and net income 80,000 − 6,000 − 927 | 73,073.00 |
| Federal bracket tax 58,523 × 14% + 14,550 × 20.5% | 8,193.22 + 2,982.75 = 11,175.97 |
| Federal BPA credit 16,452 × 14% | 2,303.28 |
| Federal s.118.7 credit 4,642.52 × 14% | 649.9528 |
| **Federal tax** | **8,222.7372** |
| Ontario bracket tax 53,891 × 5.05% + 19,182 × 9.15% | 2,721.4955 + 1,755.153 = 4,476.6485 |
| Ontario BPA credit 12,989 × 5.05% | 655.9445 |
| ON428 lines 58240 + 58300: 4,642.52 × 5.05% | 234.44726 |
| Ontario tax before surtax | 3,586.25674 |
| Surtax (3,586.26 < 5,818) | 0 |
| Ontario tax reduction (2 × 300 = 600 < 3,586.26) | 0 |
| Ontario Health Premium on 73,073: min(600 + 1,073 × 25%, 750) | 750 |
| **Total tax** | **12,558.99394** |
| **After-tax cash** 80,000 − 5,569.52 − 6,000 − 12,558.99394 | **55,871.48606** |

The engine's row equals each figure (test PEN-1). Against issue #129's PAY-12
(the same person with no contribution: tax 14,337.99394), the relief is
6,000 × (20.5% + 9.15%) = 1,779.00, and cash falls by 6,000 − 1,779 = 4,221.

### PEN-2 The same member with an explicit zero

No deduction, nothing engaged, no new row keys. Taxable 79,073, tax
14,337.99394, after-tax cash 60,092.48606: issue #129's PAY-12 figures.

### PEN-3 Defined-contribution member, 60,000, own 3,000 and employer 3,000

| Step | Amount |
|---|---|
| Premiums: base 56,500 × 4.95% / first 56,500 × 1% / EI 60,000 × 1.63% | 2,796.75 / 565.00 / 978.00 = 4,339.75 |
| Deductions: pension 3,000 (DCPP `contrib`); enhanced CPP 565 | 3,565 |
| Taxable 60,000 − 3,000 − 565 | 56,435 |
| Federal 56,435 × 14% − 2,303.28 − 3,774.75 × 14% (528.465) | 5,069.155 |
| Ontario 2,721.4955 + 2,544 × 9.15% (232.776) − 655.9445 − 3,774.75 × 5.05% (190.624875) | 2,107.702125 |
| Surtax and tax reduction | 0 and 0 |
| Health premium on 56,435: min(450 + 8,435 × 25%, 600) | 600 |
| **Total tax** | **7,776.857125** |
| **After-tax cash** 60,000 − 4,339.75 − 7,776.857125 | **47,883.392875** |
| Committed to the DCPP from household cash (`contribTotal`) | 3,000 |
| Cash left for spending and saving | 44,883.392875 |
| DCPP balance at year end (no returns): 3,000 member + 3,000 employer | 6,000 |

The employer's 3,000 changes neither tax nor cash (test PEN-9). Note: the
implementing session's first hand subtraction of the after-tax line was wrong
by 4,000 (51,883.39); the engine's 47,883.39 was checked line by line, the
subtraction was redone, and the test asserts the corrected hand figure.

### PEN-4 Member aged 66, 50,000, contribution 4,000 against zero

Premiums: base 46,500 × 4.95% = 2,301.75; first 465.00; EI 815.00; credit base
3,116.75. CPP is still payable at 66 with no pension and no election (S5
s.12(1)(c)).

| | Contribution 4,000 | Explicit zero |
|---|---|---|
| Net income | 50,000 − 4,000 − 465 = 45,535 | 49,535 |
| Federal age amount | 9,208 (below 46,432) | 9,208 − 15% × 3,103 = 8,742.55 |
| Ontario age amount | 6,342 (below 47,210) | 6,342 − 15% × 2,325 = 5,993.25 |
| Federal tax | 6,374.90 − 2,303.28 − 1,289.12 − 436.345 = 2,346.155 | 6,934.90 − 2,303.28 − 1,223.957 − 436.345 = 2,971.318 |
| Ontario tax | 2,299.5175 − 655.9445 − 320.271 − 157.395875 = 1,165.906125 | 2,501.5175 − 655.9445 − 302.659125 − 157.395875 = 1,385.518 |
| Health premium | min(300 + 9,535 × 6%, 450) = 450 | min(450 + 1,535 × 25%, 600) = 600 |
| **Total tax** | **3,962.061125** | **4,956.836** |
| After-tax cash | 50,000 − 3,581.75 − 4,000 − 3,962.061125 = 38,456.188875 | |

Difference 994.774875 = 4,000 × 19.05% (762) + 465.45 × 14% (65.163) +
348.75 × 5.05% (17.611875) + 150 of health premium.

### PEN-5 OAS recovery

100,000 of income including 9,000 of OAS: recovery 15% × (100,000 − 95,323) =
701.55. With a 5,000 pension deduction, net income 95,000 is below the
threshold: 0.

## 13. Independent verification

Performed on 2026-12-09 by the verifier (not the implementing session), without the session's fixtures. It covers the first candidate. The corrections numbered 3 and 4 below came later, from the owner's secondary review and an automated review, and were written by this same verifier, who therefore could not verify them independently. They are covered by section 14.

**Sources re-read at the source.**

| Point | Source read | Result |
|---|---|---|
| The member's contribution is deductible | Income Tax Act s.147.2(4)(a), Justice Laws, current to 2026-11-12 | Confirmed: contributions to a registered pension plan for periods after 1989, made in accordance with the plan as registered. Paragraph (a) has no dollar limit |
| Premiums are computed on gross pay | Canada Pension Plan s.12(1), Justice Laws, current to 2026-11-12 | Confirmed: income from pensionable employment "plus any deductions for the year made in computing that income", other than under s.8(1)(c) |
| | Insurable Earnings and Collection of Premiums Regulations s.2(1) and 2(3)(a.1), current to 2026-11-12 | Confirmed: earnings are the amounts paid by the employer; nothing subtracts the employee's own pension contribution |
| | CRA T4001, "Reducing remuneration on which you have to deduct income tax" (page metadata 2026-01-21) | Confirmed: a registered pension plan contribution reduces the remuneration for income tax only |
| The employer's contribution is not income | Income Tax Act s.6(1)(a)(i), current to 2026-11-12 | Confirmed: benefits derived from the employer's contributions to a registered pension plan are excepted |

Not re-read by the verifier, relied on as quoted in sections 1 to 5: s.8(1)(m), CRA's line 20700 page, Form ON428 line 1, the T4127 factors and the CRA savings-plan chart.

**Place among the deductions.** The pension deduction, the RRSP deduction and the enhanced CPP deduction are all subtracted before net income, so the total does not depend on their order; the only order-dependent step is the RRSP claim, which is limited to the income left after the other two. Confirmed in the code.

**Two households of the verifier's own, 2026, Ontario, single, age 45, no other income, computed by hand from the published 2026 amounts and compared with the engine's first-year row.**

Defined-benefit member, pay 95,000, own contribution 9,500:

| Line | By hand | Engine row |
|---|---|---|
| CPP 4,230.45 + CPP2 416.00 + EI 1,123.07 | 5,769.52 | 5,769.52 |
| Taxable income: 95,000 − 9,500 − 1,127.00 (enhanced CPP) | 84,373.00 | |
| Federal: 58,523 × 14% + 25,850 × 20.5% − 14% × (16,452 + 3,519.45 + 1,123.07) | 10,539.2372 | |
| Ontario: 53,891 × 5.05% + 30,482 × 9.15% − 5.05% × (12,989 + 3,519.45 + 1,123.07); surtax 0; health premium 750 | 5,370.20674 | |
| Total tax | 15,909.44394 | 15,909.44394 |
| After-tax cash: 95,000 − 5,769.52 − 9,500 − 15,909.44394 | 63,821.03606 | 63,821.03606 |

Defined-contribution member, pay 70,000, own contribution 3,500 to a DCPP, employer 3,500:

| Line | By hand | Engine row |
|---|---|---|
| CPP 3,956.75 + EI 1,123.07 | 5,079.82 | 5,079.82 |
| Taxable income: 70,000 − 3,500 − 665.00 | 65,835.00 | 65,835 |
| Federal 6,770.8252 + Ontario 2,935.47859 + health premium 600 | 10,306.30379 | 10,306.30379 |
| After-tax cash before the member's own contribution | 54,613.87621 | 54,613.87621 |
| Effect of the employer's 3,500 on tax and cash | none | none |
| Effect of the employer's 3,500 on the plan balance | +3,500.00 | +3,500.00 |

Every figure agrees to the last digit shown. The Canada employment amount is not in either column (it is not modelled; #148).

**Three points the verifier could not confirm, and a fourth found by the automated review, corrected in this candidate.**

1. After the member died, the defined-contribution account rolled to the surviving spouse and the employer's contribution, the member's contribution and its deduction all continued, attributed to the survivor (also reported by the automated review). The plan's member is now fixed when the projection begins; neither the employer's money nor the deduction follows the account. Test PEN-17.
2. A DCPP `contrib` with an end age after retirement, or none, was deducted in years with no employment income. It is a pension contribution only while the member is alive and has employment income. Test PEN-18.
3. After that second correction the amount entered was still taken from household cash and added to the account in those years, without a deduction and with a disclosure, because the engine had always paid `contrib` that way. The owner's secondary review of 2026-12-10 questioned it, and it does not stand: a member's contribution to a money purchase provision is made in respect of pay. Under Income Tax Act s.147.1(8)(a) (Justice Laws, current to 2026-11-12, read 2026-12-10) a plan other than a multi-employer plan becomes revocable when a member's pension adjustment in respect of a participating employer exceeds the lesser of the money purchase limit and 18% of the member's compensation from that employer for the year, so with no compensation no contribution can be made. CRA Information Circular IC98-2 (September 1, 1998, read 2026-12-10 through a text-extraction fetch) describes the one way contributions continue in a year of low or no pay: prescribed compensation for disability, reduced pay, temporary absence and parenting, within limits. The projection models none of those. So:
   * the contribution is made only in a year the plan's member is alive, has employment income, and the account is a DCPP in its accumulation stage (point 4); otherwise nothing is taken from household cash and nothing is added to the account;
   * the member's death, the member's retirement age and the account leaving the accumulation stage are established ends. A blank end age means until retirement; an end age entered beyond the last year of pay is disclosed and not applied. Tests PEN-17, PEN-18, PEN-19;
   * a contribution entered for a year before the member's retirement age with no employment income recorded cannot be established (missing pay, or a leave or disability). It is refused, not applied, and engages an UNSUPPORTED component, so advice is withheld with the named reason (named `pension.memberContributionRefused` at that time; `pension.contributionNotSupportedByPay` since section 14). Test PEN-20;
   * an account that began the projection as a DCPP keeps this rule for the whole projection, whatever type it later becomes.
   On a death at 58 with contributions entered with no end age, the previous candidate went on taking 6,386 and more a year from the survivor's cash into the account; this one takes nothing after the death.
4. The automated review of the third correction (2026-12-11) found that an account entered to convert before the member's retirement age went on receiving both contributions after its conversion age. The stored type of such an account stays DCPP until an unlock, while the projection already pays income from it as a LIF from the conversion age (`isRRIFnow`, `isLockedIn`), so a test of the stored type alone did not see that the account had left the accumulation stage. Both loops now test the stage itself: the type is DCPP and the member's age is below the account's conversion age. From the conversion age on, the member's contribution is not taken from household cash, the employer's contribution is not added, and nothing is deducted. It is an established end, so each is disclosed and no component is engaged. With no conversion age entered the conversion age is the member's retirement age, where the retirement rule already applies, and nothing new is disclosed. An employer contribution on an account that began as a DCPP and was later unlocked into a LIF is now treated the same way. In the previous candidate that one case engaged `pension.employerContributionRefused` under a reason that misdescribed it (an employer contribution "entered on a LIF account"); that component still engages for an employer contribution entered on an account that never was a DCPP (tests PEN-10 and PEN-22). Test PEN-21: conversion entered at 47, retirement at 50, pay to 49, the member's 3,000 and the employer's 2,000 with no end age. The previous candidate took 3,000 from cash, deducted it and credited 2,000 at each of 47, 48 and 49. This one makes both contributions at 45 and 46 only, and every figure at 47 to 49 equals that of the same plan with both contributions entered to end at 46.

**Limitations.** Each of the four carried with the result (one rate for all pay; past-service and voluntary contributions; contribution holidays; the pension adjustment of later years) is stated in `PENSION_CONTRIBUTION_LIMITATIONS` and reaches the summary (PEN-12). Two more are not carried on each result and are stated in the specification: no limit is applied to the amount contributed (the money-purchase limit and the plan's own terms), and a contribution that continues on prescribed compensation during a leave, a disability or a period of reduced pay is not modelled.

## 14. Independent methodology review of the corrected candidate, and the owner's decisions

**Review of 2026-12-11.** A separate agent, which wrote no commit in this
candidate and could not change it, reviewed commit `496b41b` (tree `33cf187`).
It read the issue and the owner's directions, wrote its expected treatment and
its own households from the primary sources before reading the
implementation, then ran the engine and reconciled intermediate values.

What it confirmed:

| Check | Result |
|---|---|
| Seven households of its own (2026, Ontario): premiums, taxable income, federal and Ontario tax, total tax, after-tax cash | Equal to its hand figures to the last digit. Examples of total tax, hand and engine: defined benefit member, pay 130,000, contribution 13,500: 25,670.4690; defined contribution member, pay 80,000, own 4,000 and employer 4,000: 13,151.9939; aged 67, pay 52,000, contribution 5,000: 4,125.4243; pay 74,600, contribution 6,000: 10,871.9379 |
| Intermediate values | Enhanced CPP deduction, both age amounts, the health premium tier and the OAS recovery reconcile; premiums are identical with and without a contribution |
| Multi-year cases with expectations written first | Death, retirement with a blank end age, an end age beyond retirement, no pay before retirement, conversion equal to and later than retirement, and no retirement age |
| Safeguard removal | Tests PEN-17 to PEN-22 each fail when their safeguard is removed |
| Shared fixtures | The twelve shared fixture plans are byte-identical to main `87ea0e6` |
| 2026 constants against CRA's published figures | Federal and Ontario brackets and rates, basic amounts, federal age amount, CPP, CPP2 and EI, the OAS threshold, the Ontario surtax and reduction, the health premium breakpoints and the money purchase limit match the repository data |

What it could not read at source, so did not verify there: Income Tax Act
s.60, s.118, s.146, s.147.1 and s.147.3; Regulations 8502, 8506 and 8507 as
statute text; Form ON428; TD1 and TD1ON 2026; Ontario Regulation 909. It took
the Ontario age amount and pension amount from repository data unchecked.

**Its findings, the owner's decisions of 2026-12-11, and what this head does.**

| Finding | Owner's decision | In this head |
|---|---|---|
| B1. When an account's conversion age arrives while the member still has pay, and the contributions have no end age, both contributions stopped with a disclosure only. The retire-later lever can create that state: with the conversion age entered as 60, equal to retirement, and the lever at plus two years, contributions were 0 at 60 and 61, where a blank conversion age gave 5,000 and 5,000 | Stop the contributions and withhold the affected recommendations through a fourth registry entry. A retirement-timing comparison must not favour an alternative because contributions incorrectly stopped or continued | `pension.contributionAfterConversion`, UNSUPPORTED, able to reverse a comparison. Tests PEN-21, PEN-22 and PEN-25 |
| S1. A member's DCPP contribution with no pay before retirement was refused, but an employer-only contribution and a contribution entered on the person in the same situation were dropped silently. Silent too: an employer contribution after the member's death, and an employer end age beyond retirement | Refuse and gate employer-only, person-level and member contributions where employment income is absent before retirement, under the reworded entry, with clear explanations | `pension.contributionNotSupportedByPay` replaces `pension.memberContributionRefused` and covers all three. The death and end-age cases are disclosed. An employer contribution on an account that never was a DCPP is refused whether or not pay is recorded. Tests PEN-9, PEN-20, PEN-23, PEN-26 |
| S2. No money purchase or 18% check; that limitation was in the specification only; an account-level contribution was not capped at pay | Defer comprehensive statutory limits to a follow-up. For now cap employee contributions at employment income, do not double count overlapping member inputs, disclose the unmodelled limits, and gate obviously unsupported amounts. No oversimplified statutory limit | The member's two inputs together are limited to the year's employment income, the person-level contribution first. An amount above pay engages `pension.contributionNotSupportedByPay`. A fifth limitation is carried with every result. Follow-up: issue #233. Tests PEN-8 and PEN-24 |
| S3. The text to be ratified contradicted itself on the number of components and source rows, on whether independent verification had been performed, and on dates | Correct under the standing authority | Revision row, §1.18 and this file's header corrected |
| S4. PEN-9's title claimed a safeguard no assertion exercised | Correct under the standing authority | PEN-9 now covers a year without pay and fails when the requirement is removed |
| N2. T4127 was cited in its 2027 edition for a 2026 feature | Correct under the standing authority | The 2026 edition the reviewer read is cited beside it |
| N3, N4, N6. A person-level contribution is not stopped at 71; `afterTax` differs between the two contribution inputs; "made from pay" is an inference from s.147.1(8)(a) | | Stated in §1.18 as limitations and as an inference |

The lever case after this head: with the conversion age entered as 47, equal to
retirement, and retirement moved two years later, contributions still stop at
47, the component is engaged in the alternative run, and the evaluation core's
`classifyBasis` returns `withheld` for the comparison. With a blank conversion
age the account converts at the new retirement age, contributions continue,
and nothing is engaged (test PEN-25).

**What this section does not show.** The review above was of `496b41b`. The
changes listed in the last column were made after it. They are reviewed again
by an independent agent before the owner's authorization, and that review is
recorded on the pull request, because it follows this commit. No human
professional has reviewed this component; that validation is tracked in issue
#230.
