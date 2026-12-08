# Issue #129: Employee CPP, CPP2 and EI premiums, primary-source evidence

Status: **implemented by the implementing session on 2026-12-07; independently
verified by a separate verifier on 2026-12-07 (section 11).** VERIFIED status, the
two re-baselined anchors and specification Amendment PAY-1 take effect only
through the owner's exact-SHA authorization of the head that carries them.
Sections 1 to 8 are the implementing session's work and are unchanged except
where marked.

Every figure in `src/lib/planning/taxYears.ts` and every rule in
`src/lib/planning/tax.ts` added for issue #129 is listed here with its source
address, the quoted text and the date read. Quotations are copied from the
retrieved page text. Justice Laws pages were read as raw HTML. CRA HTML pages
were read through a text-extraction fetch, because direct downloads from
canada.ca kept failing in this environment. Form ON428 (2025) was read as
`pdftotext` output from the CRA PDF.

## 1. Sources and dates read

| # | Source | Address | Currency shown | Read |
|---|---|---|---|---|
| S1 | CRA, "CPP contribution rates, maximums and exemptions" | https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/canada-pension-plan-cpp/cpp-contribution-rates-maximums-exemptions.html | Page details 2026-11-09 | 2026-12-07 |
| S2 | CRA, "Second additional CPP (CPP2) contribution rates and maximums" | https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/calculating-deductions/making-deductions/second-additional-cpp-contribution-rates-maximums.html | Page details 2026-11-09 | 2026-12-07 |
| S3 | CRA, "EI premium rates and maximums" | https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/employment-insurance-ei/ei-premium-rates-maximums.html | Page details 2025-09-16 | 2026-12-07 |
| S4 | CRA, T4127 Payroll Deductions Formulas, 124th edition, effective January 1, 2027 | https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4127-payroll-deductions-formulas/t4127-jan/t4127-jan-payroll-deductions-formulas-computer-programs.html | Edition of 2027-01-01 | 2026-12-07 |
| S5 | Canada Pension Plan, R.S.C. 1985, c. C-8 (full text, ss.8, 11.1, 11.2, 12, 18.1, 19, 20, Schedules 1 and 2) | https://laws-lois.justice.gc.ca/eng/acts/C-8/FullText.html and the section pages | As shown on the Justice Laws pages | 2026-12-07 |
| S6 | Income Tax Act, s.118.7 | https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-118.7.html | "Act current to 2026-11-12 and last amended on 2026-06-18" | 2026-12-07 |
| S7 | Income Tax Act, s.60(e.1) | https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-60.html | "Act current to 2026-11-12 and last amended on 2026-06-18" | 2026-12-07 |
| S8 | Employment Insurance Act, S.C. 1996, c. 23, ss.4, 67, 82, 96 | https://laws-lois.justice.gc.ca/eng/acts/E-5.6/section-67.html (and s.4, s.82, s.96) | "Act current to 2026-11-12 and last amended on 2026-06-18" | 2026-12-07 |
| S9 | CRA, Form ON428 Ontario Tax 2025 (5006-C E (25)) | https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/5006-c/5006-c-25e.pdf | Form year 2025 (the latest form published) | 2026-12-07 |
| S10 | CRA, "Line 30800 – CPP or QPP contributions through employment" | https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-30800-cpp-qpp-contributions-through-employment.html | Page details 2026-01-20 (tax year 2025) | 2026-12-07 |

No figure was taken from memory, from the issue text or from a secondary site.

## 2. Published parameters

### 2.1 CPP base and first additional (S1)

Columns: Year | Maximum annual pensionable earnings | Basic exemption amount |
Maximum contributory earnings | Employee and employer contribution rate (%) |
Maximum annual employee and employer contribution | Maximum annual
self-employed contribution.

> | 2025 | $71,300 | $3,500 | $67,800 | 5.95 | $4,034.10 | $8,068.20 |
> | 2026 | $74,600 | $3,500 | $71,100 | 5.95 | $4,230.45 | $8,460.90 |
> | New 2027 | $76,700 | $3,500 | $73,200 | 5.75 | $4,209.00 | $8,418.00 |

The YMPE values are already in rules data as `CPP_YMPE_PUBLISHED` (issue #98)
and are reused, not repeated. The combined rate is split by statute (S5):

* **Schedule 1** (base rate), as amended by 2026, c. 22, ss. 42 and 43:
  > 2003 to 2026 4.95 4.95 9.9 · 2027 and each subsequent year 4.75 4.75 9.5
* **Schedule 2** (first and second additional rates):
  > First Additional Contribution Rates … 2023 1.0 1.0 2.0 · 2024 and each subsequent year 1.0 1.0 2.0
  > Second Additional Contribution Rates … 2024 and each subsequent year 4.0 4.0 8.0

Check: 4.95 + 1.0 = 5.95 (2026) and 4.75 + 1.0 = 5.75 (2027), matching S1.
S4 confirms the 2027 split: "the reduction of the base CPP contribution rate
from 9.90% to 9.50%, effective January 1, 2027", the "first additional
contribution rate and second additional contribution rate will not be
impacted", the federal credit factor uses "(0.0475/0.0575)" with a maximum of
"$3,477.00", and "F5 = C × (0.0100/0.0575) + C2".

* **s.20(2)**: "For each year after 1997 the amount of a Year's Basic Exemption is $3,500."

### 2.2 CPP2 (S2, S5)

Columns: Year | Additional maximum annual pensionable earnings | Employee and
employer contribution rate (%) | Maximum annual employee and employer
contribution | Maximum annual self-employed contribution.

> | New 2027 | $87,400 | 4% | $428 | $856 |
> | 2026 | $85,000 | 4% | $416 | $832 |
> | 2025 | $81,200 | 4% | $396 | $792 |
> | 2024 | $73,200 | 4% | $188 | $376 |

**s.18.1(1)**: "The amount of a Year's Additional Maximum Pensionable Earnings
is (a) for 2024, 1.07 multiplied by the Year's Maximum Pensionable Earnings for
that year; and (b) for 2025 and each subsequent year, 1.14 multiplied by the
Year's Maximum Pensionable Earnings for that year." **s.18.1(2)**: "…the next
multiple of $100 below that amount." Check: 1.14 × 74,600 = 85,044 → 85,000;
1.14 × 76,700 = 87,438 → 87,400. Both match S2.

### 2.3 EI, outside Quebec (S3, S8)

Columns: Year | Maximum annual insurable earnings | Rate (%) | Maximum annual
employee premium | Maximum annual employer premium.

> | 2025 | $65,700 | 1.64 | $1,077.48 | $1,508.47 |
> | 2026 | $68,900 | 1.63 | $1,123.07 | $1,572.30 |
> | New 2027 | $70,800 | 1.64 | $1,161.12 | $1,625.57 |

Check: 68,900 × 1.63% = 1,123.07; 70,800 × 1.64% = 1,161.12.

## 3. Contribution rules

**Base, CPP Act s.8(1)**: "…an employee's base contribution … of an amount
equal to the product obtained when the contribution rate for employees for the
year is multiplied by the lesser of (a) the employee's contributory salary and
wages for the year paid by the employer, minus such amount as or on account of
the basic exemption for the year as is prescribed, and (b) the employee's
maximum contributory earnings for the year…"

**First additional, s.8(1.1)**: the same base, "multiplied by" "the first
additional contribution rate for employees for the year".

**Second additional, s.8(1.2)**: "…the second additional contribution rate for
employees for the year is multiplied by the amount equal to (a) the amount by
which the employee's contributory salary and wages for the year paid by the
employer" (an amount "not exceeding the employee's additional maximum
pensionable earnings for the year") "exceeds the employee's maximum pensionable
earnings for the year…"

**EI, s.67**: "…a person employed in insurable employment shall pay … a premium
equal to their insurable earnings multiplied by the premium rate…". **s.82(2)**:
no deduction once "the insurable earnings paid by the employer to the person
have reached the maximum yearly insurable earnings". **s.96(4)**: "If a person
has insurable earnings of not more than $2,000 in a year, the Minister shall
refund to the person the aggregate of all amounts deducted…". s.67 contains no
age condition.

Engine formula (`employeePayrollPremiums`, `tax.ts`), each amount rounded to cents:

```
contributory = max(0, min(earnings − 3,500, YMPE − 3,500))   (0 outside the CPP age range)
cppBase            = baseRate × contributory
cppFirstAdditional = firstAdditionalRate × contributory
cppSecondAdditional= secondAdditionalRate × max(0, min(earnings, YAMPE) − YMPE)
ei                 = earnings > 2,000 ? eiRate × min(earnings, EI maximum) : 0
```

### 3.1 Age range and the 65–69 assumption

**CPP Act s.12(1)**: contributory salary and wages do not include income
received "(a) before he reaches eighteen years of age; … (c) after they reach
sixty-five years of age if (i) a retirement pension is payable to them … and
(ii) … they make an election to exclude the income; or (d) after they reach
seventy years of age."

**s.19**: the basic exemption is prorated by month "for a year in which the
person reaches eighteen or seventy years of age or die[s]" (para. (a)) and "for
a year in which a retirement pension becomes payable" (para. (d)).

Engine:

* Ages 18 to 70 contribute; under 18 and over 70 do not (s.12(1)(a) and (d)).
* **65 to 69:** the plan collects no s.12(1)(c) election, so the engine
  assumes **no election to stop** and keeps charging contributions. This is a
  limitation carried with every supported result (§6).
* The whole-year age proxy cannot place a birthday or the month a pension
  starts. In the year a person is 18 or 70, or the year their CPP retirement
  pension becomes payable while employed, the engine charges a **full year**,
  which can overstate the premium. That year engages the APPROXIMATE component
  `payroll.employeePremiumsPartYear` (reason `PAYROLL_PREMIUMS_PART_YEAR`).
* EI applies at every age.

## 4. Tax treatment

**ITA s.118.7** (S6): "…there may be deducted the amount determined by the
formula A × B where A is the appropriate percentage for the year; and B is the
total of (a) … an employee's premium … under the Employment Insurance Act, not
exceeding the maximum amount … (b) … an employee's contribution under
subsection 8(1) of the Canada Pension Plan … not exceeding the maximum amount…".
Only the **base** contribution under s.8(1) earns the credit.

**ITA s.60(e.1)** (S7, marginal note "Enhanced CPP contributions"): "the lesser
of (i) the total of all amounts each of which is an amount payable by the
taxpayer for the year as an employee's contribution under subsection 8(1.1) or
(1.2) of the Canada Pension Plan … and (ii) the maximum amount of such
contributions payable by the taxpayer for the year under the plan". The first
and second additional contributions are **deducted in computing income**.

**CRA line 30800 page** (S10): the 2025 line 22215 maximum is "$1,074.00", which
"consists of a maximum first additional amount of $678.00 and a second
additional amount of $396.00". Check: 67,800 × 1% = 678; CPP2 2025 maximum 396.

**Form ON428 2025** (S9), Part B:

> CPP or QPP contributions: Amount from line 30800 of your return 58240
> Employment insurance premiums: Amount from line 31200 of your return 58300
> Ontario non-refundable tax credit rate × 5.05% 45

So the Ontario credit is (base CPP + EI) × the Ontario lowest rate. The 2026
form is not yet published. The engine applies the 2026 Ontario lowest rate
already in rules data (5.05%), the same rate the 2025 form shows.

Engine (`computeTax`, `tax.ts`): when, and only when, `IncomeComponents.payroll`
is present:

* `taxable = max(0, gross − RRSP deduction − (first + second additional))`, and
  net income equals it, as before. Credit phase-outs, the OAS recovery tax and
  the Ontario Health Premium are measured on that figure.
* federal credits += (base CPP + EI) × lowest federal rate;
* Ontario credits += (base CPP + EI) × lowest Ontario rate.

When `payroll` is absent, the original expressions run unchanged.

Order of deductions (`projection.ts`): the s.60(e.1) deduction is taken before
the year's RRSP deduction claim, so the claim is measured against fixed
ordinary income less that deduction. Example (test PAY-20): employment 40,000
in 2026 and 40,000 of undeducted RRSP contributions. The enhanced contribution
is 1.0% x 36,500 = 365.00, so the RRSP claim is 39,635 and 365 stays in the
carry-forward. Taxable income is zero either way. For a person with no
premiums the claim is unchanged.

## 5. Supported and unsupported cases

| Case | Treatment | Component |
|---|---|---|
| Ontario, `PersonInput.employ`, default contributions, a year with published or derived parameters | Premiums deducted from cash; deduction and credits applied | `payroll.employeePremiumsOntario` (proposed VERIFIED) |
| Same, in a year a person is 18 or 70, or starts CPP while employed | As above, full-year charge | adds `payroll.employeePremiumsPartYear` (APPROXIMATE) |
| Quebec | Nothing deducted. Reason `QUEBEC_QPP_QPIP_NOT_MODELLED`. The engine has no Quebec tax table, so a Quebec plan is refused before this point. | `payroll.employeePremiums` (UNSUPPORTED) |
| Any other province (BC, AB, custom) | Nothing deducted. Reason `PROVINCE_CREDIT_NOT_VERIFIED`. No provincial form was verified in this task. | `payroll.employeePremiums` (UNSUPPORTED) |
| A year before the rules data (before 2025) | Nothing deducted. Reason `YEAR_NOT_IN_RULES_DATA`. | `payroll.employeePremiums` (UNSUPPORTED) |

**Derived years.** After 2027, `getPayrollPremiumYear` projects the latest
published YMPE and EI maximum at the plan's indexation rate, rounding each down
to $100 as CPP Act s.18(2) and EI Act s.4(4) round. The YAMPE is computed by
s.18.1. The CPP rates are statutory. The EI rate is held at the latest
published rate, which is a planning assumption. These years already engage
`taxYear.derived` (APPROXIMATE), because every year after 2026 uses a derived
tax table.

## 6. Limitations carried with every supported result

`PAYROLL_PREMIUM_LIMITATIONS` (`types.ts`). They are added to
`ProjectionResult.payrollDisclosures` and the summary's `methodDisclosures`,
and no input can remove them:

1. Employment income is assumed to be pensionable and insurable employment.
2. All employment income comes from one employer. Overpayments from several
   employers are neither modelled nor refunded.
3. No election to stop contributing: a worker aged 65 to 69 who receives a CPP
   retirement pension keeps contributing.
4. The post-retirement benefit earned by contributions made after the pension
   starts is not modelled.
5. The Canada employment amount is not modelled, so federal tax is overstated
   by a small amount for each employed person (about $210 in 2026). Added by
   the independent verification (section 11).

The engine does not model the federal Canada employment amount (ITA s.118(10))
or the Ontario tax reduction. Both are pre-existing omissions, unchanged by
this work. The first is now disclosed with every supported result (item 5).
The Ontario tax reduction is zero in the reconciliations below and is the
subject of issue #101.

## 7. Hand-derived fixtures (2026, age 40)

| Earnings | Base 4.95% | First 1% | Second 4% | EI 1.63% | Arithmetic |
|---|---|---|---|---|---|
| 3,000 (below exemption) | 0 | 0 | 0 | 48.90 | 3,000 × 1.63% |
| 40,000 (exemption–YMPE) | 1,806.75 | 365.00 | 0 | 652.00 | 36,500 × 4.95%; 36,500 × 1% |
| 74,600 (at YMPE) | 3,519.45 | 711.00 | 0 | 1,123.07 | 71,100 × 4.95% = 3,519.45; + 711 = 4,230.45 = S1 maximum |
| 80,000 (YMPE–YAMPE) | 3,519.45 | 711.00 | 216.00 | 1,123.07 | (80,000 − 74,600) × 4% |
| 120,000 (above YAMPE) | 3,519.45 | 711.00 | 416.00 | 1,123.07 | (85,000 − 74,600) × 4% = 416 = S2 maximum |
| 68,899 / 68,900 EI | n/a | n/a | n/a | 1,123.05 / 1,123.07 | 68,899 × 1.63% = 1,123.0537 |
| 2,000 / 2,001 EI | n/a | n/a | n/a | 0 / 32.62 | s.96(4); 2,001 × 1.63% = 32.6163 |
| 2027, 120,000 | 3,477.00 | 732.00 | 428.00 | 1,161.12 | 73,200 × 4.75%; (87,400 − 76,700) × 4%; 70,800 × 1.64% |

Ages: 17 → CPP 0, EI 652.00; 18 and 67 → base 1,806.75; 70 → base 1,806.75
(part-year, APPROXIMATE); 71 → CPP 0, EI 652.00.

Two earners in one household (2026): A 120,000 → 5,769.52; B 40,000 →
1,806.75 + 365 + 652 = 2,823.75; household 8,593.27.

## 8. Complete first-year reconciliation: one Ontario employee, 80,000, 2026

| Step | Amount |
|---|---|
| Premiums: base / first / second / EI | 3,519.45 / 711.00 / 216.00 / 1,123.07 |
| Total withheld | 5,569.52 |
| s.60(e.1) deduction (711 + 216) | 927.00 |
| Taxable income (80,000 − 927) | 79,073.00 |
| Federal bracket tax: 58,523 × 14% + 20,550 × 20.5% | 8,193.22 + 4,212.75 = 12,405.97 |
| Federal BPA credit 16,452 × 14% | 2,303.28 |
| Federal s.118.7 credit (3,519.45 + 1,123.07 = 4,642.52) × 14% | 649.9528 |
| **Federal tax** | **9,452.7372** |
| Ontario bracket tax: 53,891 × 5.05% + 25,182 × 9.15% | 2,721.4955 + 2,304.153 = 5,025.6485 |
| Ontario BPA credit 12,989 × 5.05% | 655.9445 |
| ON428 lines 58240 + 58300: 4,642.52 × 5.05% | 234.44726 |
| Ontario tax before surtax | 4,135.25674 |
| Ontario surtax (4,135.26 < 5,818) | 0 |
| Ontario Health Premium (79,073 is in the 72,000–200,000 band) | 750 |
| **Total tax** | **14,337.99394** |
| **After-tax cash** (80,000 − 5,569.52 − 14,337.99394) | **60,092.48606** |

The engine's row equals each of these figures (test PAY-12). Without premiums,
the same person's tax is 15,497.2495 (PAY-11), so the relief is 1,159.2555:
927 × 29.65% = 274.8555, plus 4,642.52 × 19.05% = 884.40006.

## 9. Re-baseline of the two authorized anchors

Produced by the engine and reconciled per projection year (start year 2026).
The owner authorized exactly these two re-baselines on 2026-12-07. The
implementing session could not edit the freeze literals, so the verifier
applied them on the owner's instruction of 2026-12-07, after the independent
verification in section 11: the two literals and their two rounded
restatements in `phase0-freeze.test.ts`, and the exact restatements in
`p0-gate.test.tsx`, `valid2.test.ts`, `cpp5.test.tsx`,
`pension-eligibility.test.ts` and `room.test.ts`. Nothing else in the freeze
test changed and `phase0-freeze.fixtures.ts` is untouched. A candidate that
edits the freeze test is held by the trusted gate for the owner's manual
exact-SHA audit.

| Anchor | Main | Proposed | Change |
|---|---|---|---|
| F0-1 third, couple (`frozenCouplePlan`) | 406524.2587903573 | 405474.4169965008 | −1,049.84 |
| F0-1 fourth, accumulation (`frozenAccumulationPlan`) | 1759813.2327766686 | 1599948.233602659 | −159,865.00 |

**Couple.** B (age 64, 40,000, retiring at 65) is employed only in 2026.
Premiums are 2,823.75 (fixture above). Tax in 2026 falls by 576.61:

* (1,806.75 + 652) × (14% + 5.05%) = 468.39 of credits, plus
* the 365.00 deduction at B's marginal rate of 29.65% (20.5% + 9.15%) = 108.22.

After-tax cash falls by 2,823.75 − 576.61 = 2,247.14, which is exactly the
reduction in the 2026 surplus sweep. The smaller portfolio then lowers tax in
the retirement years by 473.23 in total. Total: −576.61 − 473.23 = −1,049.84.

**Accumulation.** Both people are employed from 2026 until 65 (A to 2045,
B to 2047). Household premiums total 278,367.28 over the run; in 2026 they are
10,849.34 (A 5,769.52 on 120,000; B 5,079.82 on 70,000). Tax in the working
years falls by 79,898.46 through the deduction and credits; in 2026 the fall
is 2,351.45. The surplus sweep falls by about 8,500 to 10,200 a year. That
leaves the portfolio 314,843 lower at the end of 2045 and 336,940 lower at the
end of 2046. Retirement-year tax falls by 79,966.54. Total: −159,865.00.

The other five F0-1 values were run before and after the change and are
bit-identical:

* 203810.54929381784
* 282372.96093106666
* 113282.75217087875
* 131458.02973093285
* 274814.67627053556

The last of these is the same on main; the literal 274814.67627053545 in the
test is matched to six decimals. F0-2, F0-3 and F0-4 pass unchanged.

## 10. Specification Amendment PAY-1

The amendment is applied in `docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md`:
a revision-history row, section 1.16, three rules-data records in section 13.2
and eight source rows in section 13.3. That document is authoritative; the
draft that stood here was removed so the two cannot diverge. The owner accepted
on 2026-12-07 that one exact-SHA authorization ratifies the methodology and the
specification text together.

## 11. Independent verification record (2026-12-07)

**Who.** A separate Claude session acting as verifier, which did not write the
implementation. It read the government pages itself and wrote its own
calculation from the statutes and CRA formulas before comparing anything with
the engine. It did not use the fixtures in sections 7 to 9.

**Sources the verifier read itself.**

| Source | What it confirmed |
|---|---|
| CRA, CPP contribution rates, maximums and exemptions (modified 2026-11-09) | 2026: YMPE 74,600, exemption 3,500, rate 5.95%, maximum 4,230.45. 2027: 76,700, 3,500, 5.75%, 4,209.00 |
| CRA, Second additional CPP contribution rates and maximums (modified 2026-11-09) | YAMPE 73,200 / 81,200 / 85,000 / 87,400 for 2024 to 2027; 4%; maximums 188 / 396 / 416 / 428 |
| CRA, EI premium rates and maximums | 2025: 65,700 at 1.64%, 1,077.48. 2026: 68,900 at 1.63%, 1,123.07. 2027: 70,800 at 1.64%, 1,161.12 |
| CRA, T4127 Payroll Deductions Formulas, 124th edition, effective 2027-01-01 | Base rate cut from 9.90% to 9.50% combined; 2027 base 0.0475 (maximum 3,477.00), first additional 0.0100 (maximum 732.00); K2 credits base CPP and EI at 0.14; F5 = C x (0.0100/0.0575) + C2; Ontario K2P at 0.0505; Canada employment amount 1,540 for 2027 |
| Income Tax Act s.118.7 and s.60(e.1), Justice Laws | The credit covers EI premiums and the contribution under CPP s.8(1); contributions under s.8(1.1) and (1.2) are deducted |
| Canada Pension Plan s.12(1), Justice Laws | Income before 18 and after 70 is excluded; after 65 only with a pension payable and an election |
| Employment Insurance Act s.96(4), Justice Laws | Premiums refunded in full when insurable earnings are not more than 2,000 |
| CRA, current-year tax rates page (2026) | Federal brackets 58,523 / 117,045 / 181,440 / 258,482 at 14%, 20.5%, 26%, 29%, 33% |
| CRA, Indexation adjustment for personal income tax and benefit amounts | Canada employment amount 1,501 for 2026 |
| Canada Pension Plan, Schedule 2, Justice Laws | First additional rate for employees 1.0% for "2024 and each subsequent year"; second additional rate 4.0% |
| Canada Pension Plan, amendments 2026, c. 22, ss. 42 and 43, Justice Laws | Schedule 1 row "2003 and each subsequent year" becomes "2003 to 2026" (4.95%); new row "2027 and each subsequent year" at 4.75% for employees |
| Canada Gazette, Part II, SI/2026-62 (registered 2026-11-18; P.C. 2026-1055 of 2026-10-30) | Brings Division 5 of Part 3 of the Spring Economic Update 2026 Implementation Act into force the day after the order was made; the employee base rate falls from 4.95% to 4.75% on 2027-01-01; the provincial consent required by CPP s.114(4) was obtained |
| Ontario, 2025 Fall Statement, descriptions of tax provisions (2025 amounts) | Employees claim 5.05% of base CPP contributions and 5.05% of EI premiums; the low-income workers credit is 5.05% of employment income to a maximum of 875 |

Not re-read by the verifier: Form ON428 (2025) itself. The Ontario credit was
confirmed from T4127 and from Ontario's own description of its tax provisions.
The consolidated Act on Justice Laws still listed the Schedule 1 amendment
under amendments not in force when read (the consolidation lags); the Gazette
order above is the authority that it is in force.

**Results.** Every check agreed with the engine.

| # | Check | Result |
|---|---|---|
| 1 | Yearly parameters for 2024 to 2040 at two indexation rates (14 combinations): none before 2025, published values for 2025 to 2027, the stated projection rule after | Agree |
| 2 | Premiums for 2,112 combinations of year, earnings (0 to 250,000, including each threshold and one cent either side) and age (17, 18, 30, 64, 65, 69, 70, 71) | Agree to the cent |
| 3 | Complete 2026 federal and Ontario tax of an Ontario employee, from the published brackets, basic personal amounts, surtax and health premium, at 20,000, 40,000, 55,000, 70,000, 100,000, 120,000 and 200,000, without and with premiums | Agree to 1e-6 |
| 4 | The seven F0-1 values on main and on the candidate | Only the couple and accumulation values differ |
| 5 | Premiums in every working year of both plans, recomputed from each row's employment income, age and year | Agree to the cent: couple 2,823.75 in 1 year; accumulation 278,367.28 over 22 years |
| 6 | First year of each plan: cash falls by premiums less tax relief | Exact |

**First-year reconciliation, derived by hand from the published rates.**

* Couple, person B, 40,000: base 1,806.75, first additional 365.00, EI 652.00,
  total 2,823.75. Credits (1,806.75 + 652.00) x (14% + 5.05%) = 468.39. The
  365.00 deduction at 20.5% + 9.15% = 108.22. Relief 576.61, which is the fall
  in B's tax (10,933.05 to 10,356.43). Person A's tax and the pension split are
  unchanged. Cash falls by 2,247.14.
* Accumulation, person A, 120,000: premiums 5,769.52. Federal credit 649.95.
  Ontario credit 234.45 x 1.20 = 281.34, because A's Ontario tax is in the
  first surtax tier. The 1,127.00 deduction at 20.5% + 11.16% x 1.20 = 381.96.
  Relief 1,313.25. Person B, 70,000: premiums 5,079.82; credits 841.02; the
  665.00 deduction at 29.65% = 197.17; relief 1,038.20. Household relief
  2,351.45 and cash down 8,497.89, as the engine shows.

**Later years.** The verifier confirmed the engine's yearly differences against
main: tax in the working years is lower by 79,898.46 and in the later years by
79,966.54 (accumulation), and by 576.61 and 473.23 (couple). The later-year
effect comes from a smaller portfolio (314,843 lower at the end of 2045) and is
an engine result. It cannot be derived by hand and was checked only for
consistency with the yearly cash differences.

**Change made after the independent Codex review (2026-12-07).** Codex found
that an RRSP claim could be made against income the enhanced CPP deduction
already removes, using up carry-forward for no tax saving. This arises only
when a person's undeducted RRSP balance and deduction limit both reach their
whole fixed income. The verifier changed one expression in `projection.ts` so
the CPP deduction is taken first (section 4), added test PAY-20 with a
hand-derived example, and confirmed that the test fails without the change,
that all seven F0-1 values are unchanged by it, and that the full suite passes.
This is the only calculation line the verifier wrote.

**Concerns and limitations the verifier reports.**

1. **The Canada employment amount is not modelled.** A complete return for an
   employee claims it (1,501 for 2026, worth 210.14 at 14%). The engine's tax
   for an employed person is therefore too high by that amount each year. The
   omission predates this work, but before this work every employed household
   was marked unsupported, and now an Ontario employee can read as verified.
   It is disclosed with every supported result (section 6, item 5). Modelling
   it is a separate methodology change that would move the same two anchors
   again.
2. Other credits for lower-income workers are not modelled either: the Ontario
   tax reduction (issue #101), the Ontario low-income workers credit and the
   Canada workers benefit.
3. Derived years project the YMPE and the EI maximum at the plan's price
   inflation. In law they follow average wages, which have usually grown
   faster, so premiums for earners above the ceilings may be understated in
   later years. Those years are already APPROXIMATE.
4. Workers aged 65 to 69 are assumed to keep contributing, the years of the
   18th and 70th birthdays are charged in full, and all employment is assumed
   pensionable and insurable with one employer.
5. The Ontario credit rests on the 2025 form, the latest published, and on the
   2027 payroll formulas. The 2026 form is not yet published.
6. The RRSP deduction is claimed against all remaining fixed ordinary income,
   which can bring taxable income below the level the personal credits already
   shelter. That rule predates this work and is unchanged.
