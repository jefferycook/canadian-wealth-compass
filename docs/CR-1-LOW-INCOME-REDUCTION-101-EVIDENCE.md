# CR-1 (issue #101): B.C. and Ontario low-income tax reductions, 2026: evidence

**Status:** integrated. The trusted gate merged PR #147 on 2026-12-09 at the audited head `17a358f9f07925cbe35958c951d76f0f6cfe957e` (main `450686d`), on the owner's exact-SHA authorization, which ratified the four protected values in §5 and specification Amendment CR-1 (§1.17). Issue #101 is closed. The reduction is applied to every projection by the owner's decision of 2026-12-09, and was independently verified that day by a verifier other than the implementing session (§11). On the same day, after integration, the verifier confirmed the Ontario 2026 amounts against Ontario's 2026 Fall Statement (§3, source ON-FS). Backlog task CWC-T-12.

**History.** The implementing session (2026-12-08) built the calculation behind an opt-in setting and left every protected value at its frozen figure, as the issue then required. On 2026-12-09 the owner decided that the reduction is to be applied in full in this change, and authorized the preparation of proposed changes to four protected anchors, three B.C. hand-derived benchmarks and three behaviour checks. The verifier removed the opt-in, re-derived the values, and wrote §5 to §7 and §11.

**Builds on:** draft research PRs #71 (B.C.) and #72 (Ontario). Each primary source those audits quote was re-read by the implementing session on 2026-12-08, and the sources that decide a value or a rule were read again by the verifier on 2026-12-09. No figure below is copied from either audit without a re-read. Where a source could not be reached, the gap is listed in §8.

## 1. Sources read on 2026-12-08

| ID   | Source                                                                                                                                                                                                                                                                                                                                                                                          | How read                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| BC-L | B.C. _Income Tax Act_, RSBC 1996 c.215, BC Laws consolidation `statreg/96215_01`, "current to November 24, 2026"                                                                                                                                                                                                                                                                                | Raw HTML downloaded, searched locally |
| BC-G | gov.bc.ca, "B.C. basic personal income tax credits", last updated April 20, 2026                                                                                                                                                                                                                                                                                                                | Raw HTML downloaded, searched locally |
| BC-R | gov.bc.ca, "Personal income tax rates", last updated April 17, 2026                                                                                                                                                                                                                                                                                                                             | Raw HTML downloaded, searched locally |
| ON-L | Ontario _Taxation Act, 2007_, S.O. 2007 c.11 Sch. A, e-Laws `statute/07t11` (current consolidation)                                                                                                                                                                                                                                                                                             | Raw HTML downloaded, searched locally |
| ON-F | CRA Form ON428 (5006-C), 2025, e-text `5006-c-25e.txt`                                                                                                                                                                                                                                                                                                                                          | Raw text saved and searched locally   |
| ON-M | Ontario Ministry of Finance, open dataset "Personal income tax rates and credits" (data.ontario.ca), 2026 resource `77bc9ec1-068a-4bb1-9a5c-05a508eb92a0` (modified 2025-12-12, sha256 `b82b34a3c48b2f3beb00d35882adb31392133ff92c19492bd0501f5f9faa028b`) and 2025 resource `60f84727-7e12-4fd4-ba06-30955d31b2ae` (sha256 `6b8d3cdbeddd9bf9ac860361101ce70976d41e8898c6e7c7b878d286b9ab3538`) | XLSX downloaded and read cell by cell |

No payroll source (TD1, T4127, T4032) supplies any figure used here.

**Read again by the verifier on 2026-12-09:**

| ID    | Source                                                                                                                                                                                                                                                                                                                       | What it settled                                                                                                                                                                                                           |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BC-G  | gov.bc.ca, "B.C. basic personal income tax credits", last updated April 20, 2026                                                                                                                                                                                                                                             | 2026: $690, $25,570, 3.56%, nil at $44,952; $690 for 2026 to 2030; indexation paused 2027 to 2030                                                                                                                         |
| BC-B  | gov.bc.ca, "B.C. provincial budget tax changes", last updated February 26, 2026                                                                                                                                                                                                                                              | The maximum credit rises by $115 to $690 for the 2026 taxation year                                                                                                                                                       |
| ON-L  | Ontario _Taxation Act, 2007_, s.20, e-Laws `statute/07t11`                                                                                                                                                                                                                                                                   | s.20(1) to (5), and in particular what s.20(2) restricts (§3)                                                                                                                                                             |
| ON-F  | CRA Form ON428, Ontario tax reduction lines 74 to 81                                                                                                                                                                                                                                                                         | Order of the lines; the spouse rule covers lines 75 and 76 only                                                                                                                                                           |
| ON-P  | ontario.ca, "Ontario Tax Reduction" (plain-language page, `page/ontario-tax-reduction`)                                                                                                                                                                                                                                      | Read for comparison only. Its wording of the spouse rule is wider than the statute and the form (§3)                                                                                                                      |
| EY    | EY Global Tax News, "Canada: Ontario Budget 2026" (30 March 2026)                                                                                                                                                                                                                                                            | Secondary cross-check only: no Ontario tax on taxable income up to $18,930, and (18,930 − 12,989) × 5.05% = 300.02                                                                                                        |
| ON-FS | Ontario, _2026 Ontario Economic Outlook and Fiscal Review_ (the 2026 Fall Statement, tabled 2026-10-29), "Descriptions of the Tax Provisions Listed in the Taxation Transparency Report, 2026", `budget.ontario.ca/2026/fallstatement/provisions.html`. Read 2026-12-09, after integration, from a copy retrieved 2026-12-08 | The Ontario Tax Reduction amounts for 2026, from a second Ontario government source that is not a payroll source: basic $300, $554 for each dependant (§3). Also the Ontario basic personal, age and pension amounts (§9) |

## 2. British Columbia, 2026

**Rule (BC-L s.4.301):** "A − B where A is **$690**, and B is **3.56%** of the amount, if any, by which the individual's income for the year exceeds **$19 400**."

- s.4.52(1)(b.1) makes s.4.301 a relevant (indexed) provision. s.4.52(4.24): for 2026 each dollar amount is indexed "except the amount of $690 referred to in section 4.301". So $690 applies as written to the whole 2026 year.
- s.4.52(4.25): no dollar amount is indexed for 2027 to 2030 (except the renter's credit).
- s.4.2(3) and s.4.79(3)(a.1): the s.4.301 amount "may be deducted only … from … the amount of tax payable under sections 4.1 and 4.8 to 4.83 minus any amounts deducted under the provisions referred to in subsections (1) and (2)". Subsection (1) lists the personal credits and the s.4.69 dividend tax credit. So the reduction comes after the dividend tax credit and cannot make B.C. tax negative: it is **non-refundable**.

**2026 figures (BC-G):** "For the 2026 tax year, the net income threshold has increased to $25,570 and the reduction factor is 3.56%. Budget 2026 increased the annual B.C. tax reduction credit from $575 to $690 for the 2026 to 2030 tax years." Table: 2026: $690, $25,570, 3.56%, maximum net income $44,952. 2025: $562, $25,020, 3.56%, $40,807.

**Threshold check:** BC-G states the 2026 B.C. CPI adjustment was 2.2%. 25,020 × 1.022 = 25,570.44, so $25,570. (The $19,400 base was not chained year by year, because the unrounded prior-year amounts are not published. The published 2025 and 2026 amounts agree with one step of s.4.52(2).)

**Zero point:** 25,570 + 690 / 0.0356 = 44,952.02. At net income $44,952 the formula leaves $0.0008, which is $0.00 to the cent. At $44,953 and above it is $0.

**Payroll figures, recorded and not used:** PR #71 reports that the CRA payroll formulas used $575 from January to June 2026 and $805 from July to December 2026, with prorated lowest rates of 5.06% and 6.14%. Neither is the annual rule. This session could not reach canada.ca to re-read T4127 (§6). The final-tax sources above govern.

## 3. Ontario, 2026

**Rule (ON-L s.20):**

- s.20(1): a credit "equal to the amount, if any, by which twice the individual's personal amount for the year exceeds the amount of tax otherwise payable by the individual for the year".
- s.20(3): personal amount = A + B + C, where A is the basic reduction, B is an eligible amount for each dependant under 18, and C is an eligible amount for each dependant with a mental or physical infirmity.
- s.20(4): basic reduction is "$205 multiplied by the individual's Ontario allocation factor". s.20(5): eligible amount is "$379 multiplied by the Ontario allocation factor". s.23(1) para. 5 indexes both annually.
- s.20(2): an individual who lives with a cohabiting spouse or common-law partner on December 31 "may include an eligible amount in his or her personal amount" only if the individual's income is the higher of the two. An "eligible amount" is the amount for a dependant (B and C). **The subsection does not restrict the basic reduction (A).** Each spouse therefore has their own basic reduction against their own Ontario tax. ON-F says the same: "only the individual with the higher net income can claim the amounts on lines 75 and 76", and line 74, the basic reduction, carries no such condition.
- **A wording difference, recorded.** ON-P says that where there is a spouse or common-law partner on December 31, only the person with the higher net income can claim the Ontario Tax Reduction. Read literally that is wider than s.20(2) and ON-F, which confine the rule to the dependant amounts. The statute and the CRA form govern (specification §13.1, tier 1), and the engine follows them. The difference matters to the survivor anchor in §5: its fall while both spouses are alive comes from the lower-income spouse's own basic reduction.
- s.20(10): "tax otherwise payable" means the Division B tax "determined without reference to this section and sections 21, 21.1 and 22". s.21 is the foreign tax credit, s.21.1 is LIFT and s.22 is the investment corporation credit. The Ontario Health Premium is in Division C, so it is outside the base.
- s.20(9): exclusions (minimum tax under Division E.1, non-residents, bankrupts, trusts).

**Ordering on the form (ON-F, 2025):** line 68 surtax; line 70 Ontario dividend tax credit; line 73 = line 71 plus additional tax for minimum tax purposes; line 74 "Basic reduction 294.00"; lines 75 and 76 "multiplied by $544"; line 78 "multiplied by 2"; line 80 "Line 78 minus line 79 (if negative, enter "0") Ontario tax reduction"; line 81 "Line 73 minus line 80 (if negative, enter "0")"; line 85 LIFT; line 89 health premium; line 90 Ontario tax. So the order is: surtax, then the dividend credit, then **the reduction**, then the foreign tax credit, then LIFT, then the food-donation credit, then the OHP is added. The reduction never reduces the OHP, and LIFT is measured after it.

**2026 figures (ON-M, 2026 resource):** "Ontario Tax Reduction for 2026: Basic reduction 300; Reduction for each child or dependant with mental or physical impairment 554". The 2025 resource gives 294 and 544, which match ON-F lines 74 to 76, so the dataset agrees with the form for the year both cover.

**Indexation cross-check (s.23(2)):** 294 × 1.019 = 299.586, so $300. 544 × 1.019 = 554.336, so $554. The 1.9% factor is the one implied by the same dataset's 2026 brackets (52,886 × 1.019 = 53,890.8, so $53,891). Because s.23(2) indexes the unrounded prior-year amount, this check is only a consistency check. The published figure is the source. **Mark for confirmation against the 2026 ON428 when CRA publishes it.**

**Confirmed against Ontario's 2026 Fall Statement (ON-FS), by the verifier on 2026-12-09.** The entry "Ontario Tax Reduction" in the descriptions of tax provisions for the Taxation Transparency Report, 2026 gives "a basic exemption of $300" and a supplementary amount of **$554** for each dependent child aged 18 or under and each dependant with a disability or infirmity. Both figures are the ones in the engine's record and in ON-M. Three further points on that page agree with the rule as implemented:

- the supplementary amount may be claimed twice for a child with a disability or infirmity, which is s.20(3): such a child is counted once in B and once in C;
- no Ontario tax is payable when tax otherwise payable is less than the total of the amounts, which is the formula's result: when tax otherwise payable is no more than the personal amount, twice the personal amount less that tax is at least the tax;
- the same page for the year before (Taxation Transparency Report, 2025, in the 2025 Fall Statement) gives $294 and $544, the amounts on the 2025 Form ON428, so the Fall Statement series and the form agree for the year both cover.

The Fall Statement page describes the provision in general terms and does not state the spouse rule. That rule is taken from s.20(2) and the form (above). The one confirmation still outstanding is the 2026 Form ON428 itself, which CRA has not yet published.

## 4. Implementation

- `taxYears.ts`: the `LowIncomeTaxReduction` type with two kinds (`incomeTested` for B.C., `taxTested` for Ontario), an optional `ProvinceTax.lowIncomeReduction`, and the 2026 B.C. and Ontario records. Alberta and Custom have none. In derived years every dollar amount takes the province's own indexation factor (the B.C. pause included) and is rounded to the dollar. The rate never indexes.
- `tax.ts`: `lowIncomeReductionCredit` and `applyLowIncomeReduction`. `computeTax` applies the reduction for every person, after the surtax and the dividend tax credit and before the Ontario Health Premium, floored at zero. No dependant is counted.
- `types.ts`: unchanged. The opt-in setting the implementing session added was removed on 2026-12-09, so there is no way to run a projection without the reduction.
- Tests: `low-income-reduction.test.ts` (34 hand-derived cases, by the implementing session) and `low-income-reduction.verification.test.ts` (the verifier's second calculation and whole-plan checks, §11).

## 5. Protected benchmark changes (proposed; owner authorization of 2026-12-09 to prepare them)

Four of the seven F0-1 values move. Exact engine output, old and new:

| F0-1 value                      |                                      Before (main `6622c0b`) |              After |              Change |
| ------------------------------- | -----------------------------------------------------------: | -----------------: | ------------------: |
| [0] Default plan lifetime tax   |                                           203810.54929381784 | 197944.12011858987 |  −5866.429175227968 |
| [1] Default plan, indexation 0% |                                           282372.96093106666 | 282372.96093106666 |                   0 |
| [2] Couple lifetime tax         |                                            405474.4169965008 |  405474.4169965008 |                   0 |
| [3] Accumulation lifetime tax   |                                            1599948.233602659 |  1599948.233602659 |                   0 |
| [4] Locked-in lifetime tax      |                                           113282.75217087875 | 112990.39880508474 | −292.35336579401337 |
| [5] Locked-in final portfolio   |                                           131458.02973093285 | 134537.31124871472 |   +3079.28151778187 |
| [6] Survivor lifetime tax       | 274814.67627053556 (literal in the test: 274814.67627053545) |  273943.4003945122 |   −871.275876023341 |

Each figure is the engine's own output, to the last digit it produces. The three that do not move are bit-identical. F0-2, F0-3, F0-4 and `phase0-freeze.fixtures.ts` are unchanged. One note on [6]: the literal that main's freeze test holds for the survivor plan differs from main's engine output in the last digits (by 1.1e-10). That difference predates this change (it is recorded in `docs/PAYROLL-PREMIUMS-129-EVIDENCE.md`), and F0-1 compares to six decimals. The new literal is the engine's exact output.

**Exact restatements re-pinned to the same four values** (rounded to the dollar where the test rounds): `p0-gate.test.tsx` P0G-11, `cpp5.test.tsx` CPP5-9, `valid2.test.ts` V2-10, `engine.test.ts` (default plan regression, 203811 to 197944), `room.test.ts` (Batch 0A golden, 203811 to 197944), `e1.test.ts` (`SURVIVOR_GOLDEN_LIFETIME_TAX` 274815 to 273943), `lockedin.test.ts` (`LOCKEDIN_GOLDEN_TAX` 113283 to 112990 and `LOCKEDIN_GOLDEN_TERMINAL` 131458 to 134537).

### 5.1 Reconciliation, year by year

Method: every row of every frozen plan was written out three times: from main's engine (`6622c0b`), from this candidate with the two reduction records removed, and from this candidate. The first two agree in every field of every row of all six runs (206 rows), so the records are the whole change. The tables below compare the first and the third. Every year whose tax differs is listed.

**[0] Default plan** (single, Ontario, age 60 in 2026). Nothing moves before age 71. From 2037 to 2061 the indexed credits bring Ontario tax otherwise payable under twice the indexed basic reduction, and tax falls in each of the 25 years. Taxable income is the same in both runs in every year. From 2057 the reduction removes Ontario income tax altogether and the $450 health premium is all that remains.

| Year | Age | Taxable income | Tax before | Tax after |  Change |
| ---- | --- | -------------: | ---------: | --------: | ------: |
| 2037 | 71  |      39,413.31 |   1,822.20 |  1,717.64 | -104.57 |
| 2038 | 72  |      39,912.17 |   1,794.25 |  1,670.71 | -123.54 |
| 2039 | 73  |      40,424.47 |   1,766.32 |  1,623.91 | -142.41 |
| 2040 | 74  |      40,950.68 |   1,738.22 |  1,576.98 | -161.24 |
| 2041 | 75  |      42,602.12 |   1,922.06 |  1,796.27 | -125.79 |
| 2042 | 76  |      43,180.97 |   1,898.73 |  1,755.59 | -143.14 |
| 2043 | 77  |      43,775.88 |   1,875.53 |  1,713.16 | -162.37 |
| 2044 | 78  |      44,387.57 |   1,852.80 |  1,671.44 | -181.36 |
| 2045 | 79  |      45,016.89 |   1,830.44 |  1,630.26 | -200.18 |
| 2046 | 80  |      45,664.84 |   1,808.69 |  1,588.00 | -220.68 |
| 2047 | 81  |      46,332.68 |   1,787.64 |  1,548.73 | -238.91 |
| 2048 | 82  |      47,021.98 |   1,767.47 |  1,508.73 | -258.74 |
| 2049 | 83  |      47,734.83 |   1,748.72 |  1,470.53 | -278.19 |
| 2050 | 84  |      48,474.10 |   1,850.33 |  1,553.42 | -296.91 |
| 2051 | 85  |      49,243.96 |   1,867.32 |  1,552.31 | -315.01 |
| 2052 | 86  |      50,051.01 |   1,856.59 |  1,522.68 | -333.90 |
| 2053 | 87  |      50,906.62 |   1,851.63 |  1,500.49 | -351.14 |
| 2054 | 88  |      51,833.51 |   1,856.67 |  1,491.05 | -365.62 |
| 2055 | 89  |      52,888.65 |   1,882.63 |  1,508.24 | -374.39 |
| 2056 | 90  |      54,302.55 |   1,973.13 |  1,605.21 | -367.91 |
| 2057 | 91  |      41,796.95 |     664.86 |    450.00 | -214.86 |
| 2058 | 92  |      41,971.92 |     669.40 |    450.00 | -219.40 |
| 2059 | 93  |      42,817.14 |     674.01 |    450.00 | -224.01 |
| 2060 | 94  |      43,714.43 |     678.68 |    450.00 | -228.68 |
| 2061 | 95  |      44,632.34 |     683.48 |    450.00 | -233.48 |

Sum of the 25 changes: -5,866.43. No year rises. The 0% indexation variant [1] does not move because its brackets and credits stay at 2026 levels while income inflates, so Ontario tax otherwise payable is never under $600.

**[4] and [5] Locked-in plan** (Ontario tax, Manitoba LIRA, age 54 in 2026).

| Year | Age | Taxable before | Taxable after | Tax before | Tax after |  Change |
| ---- | --- | -------------: | ------------: | ---------: | --------: | ------: |
| 2028 | 56  |      18,857.68 |     18,845.42 |     100.93 |      0.00 | -100.93 |
| 2029 | 57  |      19,083.44 |     19,069.16 |     157.06 |     20.60 | -136.46 |
| 2030 | 58  |      19,299.29 |     19,283.91 |     228.23 |     56.54 | -171.68 |
| 2031 | 59  |      19,503.38 |     19,487.69 |     301.66 |     93.28 | -208.37 |
| 2032 | 60  |      41,543.56 |     40,833.76 |   4,989.56 |  4,851.33 | -138.23 |
| 2054 | 82  |      58,312.80 |     60,744.94 |   3,090.98 |  3,554.30 | +463.32 |

Ages 56 to 59: taxable income is about $19,000, Ontario tax otherwise payable is under $600, and the reduction removes most or all of it (-617.45). Age 60: the same effect on a larger income (−138.23). The tax saved stays invested, so the registered balance is larger and the payout at age 82 is larger (+463.32 of tax). Net −292.35. The final portfolio is +3,079.28 higher for the same reason.

**[6] Survivor plan** (couple, Ontario, ages 70 and 68 in 2026; one survivor from 2034).

| Year | Ages    | Alive | Taxable before | Taxable after | Tax before | Tax after |  Change |
| ---- | ------- | ----- | -------------: | ------------: | ---------: | --------: | ------: |
| 2026 | 70 / 68 | both  |     100,483.10 |    100,483.10 |   8,571.99 |  8,484.33 |  -87.66 |
| 2027 | 71 / 69 | both  |     103,159.97 |    103,162.91 |   8,801.03 |  8,685.16 | -115.87 |
| 2028 | 72 / 70 | both  |     105,918.05 |    105,925.01 |   9,090.66 |  8,898.88 | -191.78 |
| 2029 | 73 / 71 | both  |     108,758.33 |    108,772.07 |   9,376.00 |  9,132.62 | -243.38 |
| 2030 | 74 / 72 | both  |     111,684.05 |    111,706.59 |   9,606.88 |  9,470.56 | -136.32 |
| 2031 | 75 / 73 | both  |     115,795.82 |    115,824.00 |  10,084.96 |  9,979.21 | -105.75 |
| 2032 | 76 / 74 | both  |     118,957.37 |    118,990.42 |  10,337.14 | 10,217.65 | -119.49 |
| 2033 | 77 / 75 | both  |     123,313.85 |    123,352.46 |  10,837.30 | 10,768.13 |  -69.17 |
| 2034 | 78 / 76 | one   |      82,255.42 |     82,296.98 |   9,893.00 |  9,900.31 |   +7.31 |
| 2035 | 79 / 77 | one   |      83,796.92 |     83,840.23 |  10,114.46 | 10,122.08 |   +7.62 |
| 2036 | 80 / 78 | one   |      85,081.53 |     85,126.80 |  10,262.77 | 10,270.76 |   +7.99 |
| 2037 | 81 / 79 | one   |      86,355.95 |     86,403.25 |  10,406.60 | 10,414.97 |   +8.37 |
| 2038 | 82 / 80 | one   |      87,618.82 |     87,668.23 |  10,545.59 | 10,554.36 |   +8.77 |
| 2039 | 83 / 81 | one   |      88,868.71 |     88,920.31 |  10,679.38 | 10,688.57 |   +9.18 |
| 2040 | 84 / 82 | one   |      90,104.11 |     90,157.99 |  10,807.50 | 10,817.11 |   +9.61 |
| 2041 | 85 / 83 | one   |      91,323.48 |     91,379.72 |  10,930.05 | 10,940.11 |  +10.06 |
| 2042 | 86 / 84 | one   |      92,525.10 |     92,583.81 |  11,046.37 | 11,056.90 |  +10.52 |
| 2043 | 87 / 85 | one   |      93,707.19 |     93,768.46 |  11,155.94 | 11,166.94 |  +11.00 |
| 2044 | 88 / 86 | one   |      94,867.93 |     94,931.86 |  11,258.71 | 11,270.21 |  +11.50 |
| 2045 | 89 / 87 | one   |      96,005.32 |     96,072.01 |  11,354.03 | 11,366.05 |  +12.02 |
| 2046 | 90 / 88 | one   |      97,117.30 |     97,186.86 |  11,441.56 | 11,454.12 |  +12.56 |
| 2047 | 91 / 89 | one   |      98,201.65 |     98,274.20 |  11,520.72 | 11,533.84 |  +13.12 |
| 2048 | 92 / 90 | one   |      99,256.09 |     99,331.75 |  11,591.12 | 11,604.82 |  +13.70 |
| 2049 | 93 / 91 | one   |     100,278.20 |    100,357.08 |  11,652.33 | 11,666.63 |  +14.30 |
| 2050 | 94 / 92 | one   |     101,265.40 |    101,347.65 |  11,703.76 | 11,718.69 |  +14.93 |
| 2051 | 95 / 93 | one   |     102,215.01 |    102,300.74 |  11,744.80 | 11,760.38 |  +15.58 |

While both are alive the pension-split search settles where the lower-income spouse's Ontario tax is inside the reduction band, and household tax falls in each of the eight years (-1,069.42). In the 18 survivor years the slightly larger registered balance raises tax a little each year (+198.15). Net −871.28.

**[2] Couple and [3] accumulation.** No tax figure moves in either. In the couple plan one displayed figure does change (§7).

## 6. Hand-derived benchmarks and behaviour checks that change

**Three B.C. hand-derived benchmarks** (`tax.benchmarks.bc-ab.test.ts`), each at net income of 40,000 and age 65. The reduction is 690 − 0.0356 × (40,000 − 25,570) = 690 − 513.708 = **176.292**, and each benchmark falls by exactly that:

| Case                                                  |    Before |   After |
| ----------------------------------------------------- | --------: | ------: |
| 40,000, full age amount                               | 1,167.992 | 991.700 |
| with pension income of 500                            | 1,139.992 | 963.700 |
| with pension income of 5,000 (credit capped at 1,000) | 1,111.992 | 935.700 |

No other B.C. or Alberta benchmark moves: every other B.C. case has net income of $44,952 or more, or no tax to reduce.

**Three behaviour checks.** None of these is a protected value. Each depended on Ontario tax being positive at a low income.

1. `engine.test.ts`, "charges no tax below the lower of the two basic personal amounts". At 15,000 the Ontario tax of (15,000 − 12,989) × 5.05% = 101.5555 is under $600, so the tax is now nil, and the assertion that it was above zero is replaced by hand-derived values: 15,000 gives 0; 17,000 gives 76.72, federal only; 20,000 gives 2 × 354.0555 − 600 = 108.111 of Ontario tax plus 496.72 federal = 604.831.
2. `pension-eligibility.test.ts`, "age 60, mandatory RRIF minimum". The balance moves from 400,000 to 900,000. At 400,000 the minimum of 13,333 carries no tax with or without the pension credits, so the test could no longer tell an eligible payment from an ineligible one. At 900,000 the credits are worth $370.70.
3. `valid2.test.ts`, V2-5. The fixture `uniqueShortfallAutoPlan` moves from spending of 55,000 to 58,000. At 55,000 two withdrawal orders now tie on shortfall years, which is the other half of V2-5. At 58,000 the four orders have 7, 6, 9 and 7 shortfall years with and without the reduction, and the test now asserts that premise.

## 7. Other outputs that change

**The reported marginal rate.** `row.margRate` is the lower of the living spouses' rates, each measured by adding $1,000 of ordinary income (`approxMarginal`, specification §1.14). Inside a reduction band that rate is now the real one:

- Ontario, tax otherwise payable under the basic reduction: the Ontario part is 0% instead of 5.05%.
- Ontario, tax otherwise payable between one and two times the basic reduction: the Ontario part is 10.10%, because each dollar of tax also takes away a dollar of reduction.
- B.C., net income between the threshold and the zero point: the B.C. part rises by 3.56 points.

In the frozen couple plan the reported rate changes in 17 of 25 years (for example 19.05% to 14.00%), although no tax figure moves: the rate is measured on each spouse's income before pension splitting, and the lower-income spouse's income before the split is inside the band. The rate feeds three displays and no calculation: the summary's marginal rate, the "high marginal rate" finding (above 43%) and the savings-account suggestion (30% or more). Rates inside the bands are far below both tests. No protected value includes the rate.

## 8. Limitations

1. **No dependants.** The engine has no dependant input, so the Ontario amounts for dependants under 18 and for dependants with an infirmity (s.20(3) B and C, $554 each for 2026) are never counted, and the rule that gives them to the higher-income spouse (s.20(2)) is not modelled. Ontario tax is **overstated** for a household that has such a dependant and Ontario tax otherwise payable under twice its full personal amount. `perDependant` is stored and tested at function level only.
2. **How that case is gated.** This change adds no registry component: the projection file is outside its permitted files, and there is no input to test. The gate is built in two steps, both open on 2026-12-09:
   - issue #151 gives the engine a plan-level dependants input (none, some or absent). "Some" engages an UNSUPPORTED component, so the result is never labelled verified, the advice gate names the reason, and a comparison the omission could reverse is withheld. A note on #151 records that the Ontario dependant amounts fall under that component;
   - issue #160 has the household profile and the Guided journey ask the question, passes the answer to that input, and blocks a plan that has not answered. Without it a consumer plan would reach the engine with no answer and read as if it had no dependants.

   Until both are on main the limitation is disclosed here and in the specification (§1.17), no screen collects dependants, and no consumer-facing deployment is permitted (issue #155, "How an omission is kept from misleading anyone").

3. **LIFT (Ontario s.21.1) is not modelled.** Its order relative to the reduction is recorded in §3.
4. **Minimum tax.** The B.C. s.4.8 and Ontario line 72 additions and the Ontario s.20(9)(a) exclusion are not modelled (the engine has no AMT).
5. **Residency and allocation factor.** A full-year resident of the province is assumed (Ontario allocation factor of 1). The s.20(9) exclusions are not modelled. A person who was not resident in Canada at the start of the year would get the reduction here and not in law.
6. **Net income.** The engine uses taxable income as net income (specification §1.11). The B.C. reduction is tested on net income.
7. **Rounding.** The engine does not round to cents. At B.C. net income of $44,952 it leaves a credit of $0.0008, which the form would show as $0.00.
8. **Derived years** index from the rounded 2026 amount and round to whole dollars. The statutes index the unrounded prior-year amount. This is a planning approximation, carried by the existing `taxYear.derived` component.
9. **Ontario 2026 amounts** ($300 and $554) are confirmed from two Ontario government sources: the Ministry of Finance dataset (ON-M, read by the implementing session) and the 2026 Fall Statement (ON-FS, read by the verifier). They are not yet confirmed from a 2026 Form ON428. Confirm against the form when CRA publishes it.
10. **Sources not reachable by the implementing session:** canada.ca (CRA T4127 and the 2026 ON428 returned 404 or transfer errors) and Statistics Canada (blocked by the network policy). The payroll comparison in §2 relies on PR #71 and is not used for any value.

## 9. Existing 2026 tables compared (issue scope item 5)

Every 2026 value checked in the engine agrees with the final-tax sources read here. No value was changed, and no owner decision arises:

- B.C. (BC-R, BC-G): brackets 50,363 / 100,728 / 115,648 / 140,430 / 190,405 / 265,545 at 5.60% / 7.70% / 10.50% / 12.29% / 14.70% / 16.80% / 20.50%. s.4.1(1)(a) in BC-L reads "5.6%". BPA $13,216, age $5,927 reduced above $44,119, pension $1,000 not indexed, eligible dividend credit 12%.
- Ontario (ON-M): brackets 53,891 / 107,785 / 150,000 / 220,000 at 5.05% / 9.15% / 11.16% / 12.16% / 13.16%; BPA $12,989; age $6,342; pension $1,796; surtax over $5,818 (20%) and $7,446 (additional 36%, 56% in total); eligible dividend credit 10%. The Ontario age-amount threshold ($47,210) is not in ON-M. It was confirmed on 2026-12-09 from ON-FS, which gives the age credit on up to $6,342, reduced by 15% of net income above $47,210, with the basic personal credit on $12,989 and the pension income credit on up to $1,796: the engine's four values.
- The engine's Ontario comment cites TD1ON 2026 (a payroll form) for these values. ON-M is a non-payroll source that gives the same numbers.

## 10. Specification

Amendment CR-1 is in the canonical specification in this change: §1.17 (the rule, its order, its status and its limitations), two rules-data records in §13.2, three source rows in §13.3, the §13.3a gap marked resolved with the payroll figures it quoted corrected, and the §14.3 row. It is ratified only by the owner's exact-SHA authorization of the head that carries it, under the single-approval process the owner set on 2026-12-07.

## 11. Independent verification record (2026-12-09)

By a verifier other than the implementing session. The checks are in `src/lib/planning/low-income-reduction.verification.test.ts`, which calls neither `lowIncomeReductionCredit` nor `applyLowIncomeReduction` and reads no statutory amount from the engine's records.

1. **A second calculation at every point of a grid.** For Ontario and B.C., for 2026, 2030, 2031 and 2045 (at 2% indexation), the tax is recomputed as: the engine's tax with the reduction records removed, less the smaller of the provincial tax inside it (found by difference against a province that charges nothing, with the health premium taken out) and the reduction from the statute, with the yearly amounts keyed in by hand. The grid is 8,658 income cases per province and year (three ages, three levels of eligible dividends, with and without pension income, ordinary income from 0 to 120,000 in steps of 250): 69,264 comparisons. The engine agrees with every one to within a billionth of a dollar. Each province and year reaches all three cases: tax removed, tax reduced, no reduction.
2. **The records are the whole change.** With the records removed, the candidate returns all seven F0-1 values of main, and every field of every row of the six frozen runs equals main's (§5.1).
3. **The new values.** With the records, the candidate returns the four values in §5, and the other three unchanged.
4. **Spouses.** Two Ontario spouses with 20,000 each: each pays 604.831 (Ontario 2 × 354.0555 − 600 = 108.111, federal 496.72). Each has their own basic reduction and no dependant amount is counted.
5. **Seven changes to the engine, each made on purpose and each caught by these checks:** the B.C. rate at 3.60%; the Ontario basic reduction at $294; the B.C. threshold at $25,750; the reduction indexed one year too far; the reduction taken before the dividend tax credit; the reduction also taken off the health premium; one dependant counted.
6. **Sources.** BC-G, BC-B, ON-L s.20, ON-F and ON-P read again on 2026-12-09, with the result in §1 and §3.
7. **Ontario amounts, added after integration at the owner's request (2026-12-09).** When the candidate was authorized, the verifier's own check of the $300 and $554 was the indexation of the 2025 form amounts and two secondary sources, because the Ministry's dataset could not be reached from the verifier's environment. The verifier has since read both amounts in Ontario's 2026 Fall Statement (ON-FS, §3). No value, test or calculation changes as a result.

The full suite, the freeze suite, the type check and the build pass on the candidate head. The counts are in the pull request. After integration the same checks were repeated on main `450686d`, whose tree is the audited tree `7ab8a29b900395f6182f4b5680e9b9675ba4e95a`: 1,233 of 1,233 tests, the freeze suite 4 of 4, and a clean type check.
