# CPP-5: s.58(2) combined retirement + survivor's pension, implementation evidence

Issue #98 (Backlog-Task-ID CWC-T-09). **Review class: FINANCIAL METHODOLOGY.**
This note supports the pull request that supersedes draft PR #119. **The owner
ratified the supported calculation and its specification amendment on
2026-12-02** (section 13); the amendment is applied to
`docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md` in the same commit.
Ratification covers the supported calculation only. The path is registered as
`cpp.survivorS58Components` (**APPROXIMATE**) and still blocks advice and
automatic selection; ratification does not lift that gate. The legacy rule
stays **OPEN [C]** for every plan without component records, and the remaining
statutory coverage gaps are tracked in issue #125.

## 1. What changed and what did not

- **Reused from PR #119 (unchanged logic):** `cppCombinedSurvivorPension()` in
  `src/lib/planning/benefits.ts`, its fixtures F1 to F5 and sections 2 to 4 below.
- **Added, calculation:** hand-derived fixtures resolving both Codex P2 findings
  on PR #119 (section 4a).
- **Added, input model:** optional `PersonInput.cppComponents`
  (`CppComponentInput { base, firstAdditional, secondAdditional }`) in
  `src/lib/planning/types.ts`, and `validateCppComponentInput()` in `benefits.ts`.
- **Added, rules data:** `CPP_YMPE_PUBLISHED` (2022 to 2026) and
  `cppMpeaPublished()` in `src/lib/planning/taxYears.ts` (additions only).
- **Added, production integration:** `cppS58SurvivorForYear()` in `benefits.ts`
  and its single call site in `projection()` (section 7).
- **Added, advice gate:** registry entries `cpp.survivorS58Components`
  (APPROXIMATE, blocks automatic selection) and `cpp.survivorS58Fallback`
  (UNSUPPORTED, non-substitutive, blocks automatic selection) in `types.ts`.
  No existing entry, status or gate is changed.
- **Added, output:** optional `ProjectionRow.cppSurvivorS58` (section 9).
- **Unchanged:** the legacy `cppSurvivorBenefit()` and its `cppCombinedMax`
  ceiling; every golden anchor; every VERIFIED flag; `phase0-freeze.test.ts`;
  the canonical specification. A plan without the record produces an identical
  projection (section 10).

## 2. Primary sources (read directly 2026-12-01)

Read from the Justice Laws HTML, which showed "Act current to 2026-11-12 and
last amended on 2026-10-31". Tags were stripped and the text below is quoted
from that output.

- s.58: <https://laws-lois.justice.gc.ca/eng/acts/C-8/section-58.html>
- s.46: <https://laws-lois.justice.gc.ca/eng/acts/C-8/section-46.html>
- s.45: <https://laws-lois.justice.gc.ca/eng/acts/C-8/section-45.html>

Key text:

- **s.58(2)(c)** applies to "a survivor who has reached 65 years of age and who
  was born after December 31, 1932 and whose retirement pension commences to be
  payable after December 31, 1997". It is the aggregate of:
  - (i) the lesser of (A) "A – B" and (B) the base-ceiling amount, with A = "60%
    of … the contributor's retirement pension … calculated as provided in
    subsection (3)" and B = "the lesser of (I) 40% of A, and (II) 40% of … the
    survivor's retirement pension … calculated as provided in paragraph 46(1)(a),
    without regard to subsections 46(3) to (6), and adjusted in accordance with
    subsection 45(2)";
  - (ii) A − B on the (3.1) portion, with the 46(1)(b) own portion "without regard
    to subsections 46(3.1) to (6)";
  - (iii) A − B on the (3.4) portion, with the 46(1)(c) own portion.
- **Base ceiling ((c)(i)(B), and (a)(i)(B)(II) in the same words):** "an amount
  that, when added to the amount of the portion of the survivor's retirement
  pension that is calculated as provided in paragraph 46(1)(a), without regard to
  subsections 46(3) to (6), and adjusted in accordance with subsection 45(2), is
  equal to the amount of a benefit of 25% of 1/12 of the survivor's Maximum
  Pensionable Earnings Average for the later of the year in which the survivor
  first became qualified to receive the survivor's pension and the year in which
  the survivor's retirement pension commenced to be payable, adjusted in
  accordance with subsection 45(2) as if the benefit had commenced to be payable
  in [that later year]". The ceiling appears **only** in the base limb.
- **s.58(2)(a)** (under 65, own pension commencing after December 31, 1997) has
  the same structure with C = 37.5% in place of A = 60%, and D in place of B. It
  adds "(A) a flat rate benefit … or, if a post-retirement disability benefit is
  payable to the survivor, the greater of (I) the flat rate benefit, and (II) the
  post-retirement disability benefit". That term sits outside the base minimum.
- **s.58(2)(b)** applies under 65 when the own pension commenced before 1998.
  **s.58(2)(d)** covers "any other case", including a survivor born before 1933
  and a survivor aged 65 or over whose own pension commenced before 1998.
- **s.46(1)** splits the pension into (a) 25% of average monthly pensionable
  earnings, (b) 8.33% of first additional and (c) 33.33% of second additional
  monthly pensionable earnings.
- **s.46(3) and (3.1)** set the claiming-age adjustment factors. s.58(2)
  excludes them, so **claiming age does not enter the s.58(2) calculation**.
- **s.45(2)** provides for annual indexation by the ratio of successive years'
  Pension Index.

**Additional sources read directly on 2026-12-02 for the integration** (Justice
Laws, "Act current to 2026-11-12 and last amended on 2026-10-31"):

- **s.42(1), "Maximum Pensionable Earnings Average"**
  (<https://laws-lois.justice.gc.ca/eng/acts/C-8/section-42.html>): "the average
  of the Year's Maximum Pensionable Earnings for that year and (a) where the year
  is before 1998 or the date of birth of the contributor is before January 1,
  1933, the two previous years, or (b) in any other case, (i) where the year is
  1998, the three previous years, and (ii) where the year is after 1998, the four
  previous years".
- **s.46(5)**: "Unless otherwise provided by an agreement under section 80, if a
  person receives a retirement pension under this Act and a survivor's pension
  under this Act and the survivor's pension is at any time reduced from its full
  amount under subsection 58(2), any downward adjustment factor resulting from
  the application of subsection (3), (3.1) or (4) at that time shall not be
  applied to the whole of the basic monthly amount of the retirement pension ...
  but only to the amount remaining when that basic monthly amount is reduced by
  the product obtained by multiplying (a) the amount by which the survivor's
  pension has been reduced by (b) the ratio that the Pension Index for the year
  in which the retirement pension first commenced to be payable bears to the
  Pension Index for the year in which the survivor's pension is reduced."
- **s.58(3)**: the deceased's portion is the s.57(2) amount multiplied "by the
  ratio that the Pension Index for the year that includes that month bears to
  the Pension Index for the year in which the contributor died".
- **YMPE (s.18)**: Canada Revenue Agency, "CPP contribution rates, maximums and
  exemptions"
  (<https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/canada-pension-plan-cpp/cpp-contribution-rates-maximums-exemptions.html>,
  page details 2026-11-09, read again 2026-12-02), "Maximum annual pensionable
  earnings": 2022 $64,900; 2023 $66,600; 2024 $68,500; 2025 $71,300; 2026
  $74,600; **2027 $76,700**. 2026 MPEA = 345,900 / 5 = **69,180**; monthly base
  ceiling 25% × 69,180 / 12 = 1,441.25. 2027 MPEA = (66,600 + 68,500 + 71,300 +
  74,600 + 76,700) / 5 = 357,700 / 5 = **71,540**; annual base ceiling 25% ×
  71,540 = **17,885**.

## 3. Implementation contract (as coded)

All amounts are monthly and unrounded. For each component k:

| Branch | Entitlement | Offset | Component amount |
|---|---|---|---|
| (c) 65+ | A_k = 0.60 × deceased_k | B_k = min(0.4·A_k, 0.4·own_k) | base: min(A−B, ceiling − own_base); additional: A−B |
| (a) <65 | C_k = 0.375 × deceased_k | D_k = min(0.4·C_k, 0.4·own_k) | base: min(C−D, ceiling − own_base); additional: C−D; plus max(flat, PRDB) |

The function fails closed and returns `status: "unsupported"` in these cases:

- branch (b) or (d);
- any amount that is non-finite or negative;
- a birth year or commencement year that is not an integer;
- **negative ceiling room** (own base above the ceiling). Whether a valid
  contribution history can produce this, and how the statute's "amount that,
  when added to …" then applies, is unresolved. The function does not clamp it
  (see #53, section 4.3).

`combinedMaxCrossCheck` (the published `cppCombinedMax`) is only reported in
`crossCheck`. It never changes the result.

The backlog's "explicitly rejected shortcuts" do not appear in the new code:

- it does not swap `survOwnCpp` for `base65`;
- it does not multiply `cppCombinedMax` by `cppFactor`;
- it does not use the retirement maximum in place of the combined maximum;
- it applies no scalar ceiling of any kind.

## 4. Fixtures (synthetic, hand-derived, monthly)

Common inputs, unless a row says otherwise:

- deceased portions (base / first / second) = 1000 / 60 / 30;
- survivor's own unadjusted portions = 800 / 50 / 10;
- ceiling = 1200;
- flat rate = 300.

These are **invented numbers chosen for clean arithmetic**. They are not
Service Canada cases.

| ID | Case | Derivation | Expected |
|---|---|---|---|
| F1 | 65+, cap not binding | base 600−min(240,320)=360, min(360,400)=360; first 36−min(14.4,20)=21.6; second 18−min(7.2,4)=14 | **395.60** |
| F1-defer/early | Same record, claimed at 60, 65 or 70 | Claim age is not an input (s.46(3)–(6) disregarded) | **395.60** |
| F1-legacy | Legacy scalar rule applied to the pension *as received* | deferrer: 1531.56 − 860×1.42 = 310.36 (understates); early starter: min(654, 1531.56 − 860×0.64 = 981.16) = 654 (overstates) | documents the backlog's direction of error |
| F2 | Cap binds, base only | own 1000; room 200; A−B = 600−240 = 360 → 200; trim 160 | **200.00** |
| F3 | Own limb is the lesser | own 300; B = min(240,120) = 120 → 480; room 900 | **480.00** |
| F4 | 65-crossing, age 64 under (a) | 300 + (375−150=225) + (22.5−9=13.5) + (11.25−4=7.25) | **545.75** |
| F4-PRDB | Age 64, PRDB 350 | 350 + 225 + 13.5 + 7.25 | **595.75** |
| F4-65 | Same record at 65, under (c) | = F1 | **395.60** |
| F5 | Base capped, additional components uncapped | own base 1000, ceiling 1100 → room 100; 100 + 21.6 + 14 | **135.60** |
| F-zero | Zero room | ceiling 800 → base 0; 0 + 21.6 + 14 | **35.60** |

Every row was re-derived in exact rational arithmetic (Python `fractions`), in
a script separate from the engine. The results matched the table.

## 4a. Codex P2 findings on PR #119: resolution (hand-derived)

**P2-1, under-65 binding ceiling, both flat-rate alternatives.** Inputs as F4
(age 64, deceased 1000 / 60 / 30, own 800 / 50 / 10, flat 300). Under s.58(2)(a):
C − D = 375 − 150 = 225 (base), 22.5 − 9 = 13.5, 11.25 − 4 = 7.25. Term (A) sits
outside the (B) minimum, so it is never capped together with the base amount.

| Ceiling | Room | Base | Flat 300 | PRDB 350 |
|---|---|---|---|---|
| 900 | 100 | min(225, 100) = 100 | 300 + 100 + 13.5 + 7.25 = **420.75** | **470.75** |
| 800 | 0 | 0 | 300 + 0 + 13.5 + 7.25 = **320.75** | **370.75** |

A reading that capped (flat + base) together at room 100 would give 120.75; the
test asserts the result is not that.

**P2-2, fractional cents (unrounded contract).** Deceased base 1000.01:

- 65+: A = 600.006; 0.4A = 240.0024 (< 320); A − B = 360.0036 (room 400);
  total 360.0036 + 21.6 + 14 = **395.6036**.
- under 65: C = 375.00375; 0.4C = 150.0015; C − D = 225.00225; total
  300 + 225.00225 + 13.5 + 7.25 = **545.75225**.

The tests also assert the result differs from the cent-rounded value. This pins
only that no intermediate rounding is applied; it does **not** settle the
statutory payment-rounding question (section 11, item 3).

The Codex comments proposed 420.75, 470.75, 395.6036 and 545.75225. Each was
re-derived from the statute above before use, not copied.

## 4b. End-to-end fixtures through `projection()` (hand-derived, synthetic)

Test file: `src/lib/planning/cpp-s58-2.projection.test.ts`. Annual amounts,
indexation off (`inflation: 0`) unless stated. Deceased B: 15,000 / 900 / 120
(= `cpp.amt` 16,020). The annual base ceiling is 25% of the MPEA for the
ceiling year, the average of the five YMPE values ending in that year
(section 6). YMPE is published to 2027 (76,700). With indexation off a later
YMPE stays at 76,700, so the ceiling is 17,295 for 2026, 17,885 for 2027,
18,390 for 2028, 18,800 for 2029, 19,070 for 2030 and 19,175 from 2031. Legacy
figures use the existing 2026 table: survivor max 65+
10,855.08, combined max 18,378.72, flat 2,858.04 (all annualized).

| Case | Survivor A | s.58(2) derivation | s.58(2) | Legacy | Δ / yr |
|---|---|---|---|---|---|
| Deferrer (CPP 70, commences 2030; B dies 2028; ceiling year 2030) | 11,000 / 600 / 0 | base 9,000 − min(3,600, 4,400) = 5,400 (room 19,070 − 11,000 = 8,070); first 540 − min(216, 240) = 324; second 72 − 0 = 72 | **5,796** | min(9,612, 10,855.08, 18,378.72 − 11,600) = **6,778.72** | −982.72 |
| Starts in death year (CPP 67, 2028; ceiling year 2028) | same | same (room 18,390 − 11,000 = 7,390) | 5,796 | 6,778.72 | −982.72 |
| Binding ceiling, started before death (CPP 65 in 2025; ceiling year 2028) | 13,095 / 600 / 0 | base 9,000 − min(3,600, 5,238) = 5,400; min(5,400, 18,390 − 13,095 = 5,295) = 5,295 (trim 105); 324; 72 | **5,691** | min(9,612, 10,855.08, 18,378.72 − 13,695) = **4,683.72** | +1,007.28 |
| Crossing 65 (A 64 in 2027 when B dies; CPP 65) | 11,000 / 600 / 0 | 64: s.58(1), legacy 2,858.04 + 0.375 × 16,020 = 8,865.54; 65: as deferrer | 5,796 at 65 | 8,865.54 at 64 | n/a |
| Early starter (CPP 62) | 11,000 / 600 / 0 | s.46(5) engaged → unsupported | legacy | legacy | 0 |

Lifetime (ages to 80): deferrer 11 years × −982.72 = **−10,809.92**; binding
ceiling 13 years × +1,007.28 = **+13,094.64**. The pension actually paid keeps its
claiming-age factor (deferrer own CPP 11,600 × 1.42 = 16,472).

Indexed mode (2%): the deceased and own portions scale by infFac =
1.02^(yr − 2026) (section 8). The ceiling year is 2030. YMPE 2026 and 2027 are
published and 2028 to 2030 are projected from 76,700 at 2%, so MPEA 2030 =
(74,600 + 76,700 × (1 + 1.02 + 1.02² + 1.02³)) / 5 = 78,145.46672 and the
ceiling is 19,536.36668 × 1.02^(yr − 2030). It does not bind, so the s.58(2) amount is
5,796 × infFac and the legacy amount 6,778.72 × infFac.

Review case (independent review of PR #121): own 12,000 / 600 / 0 with
qualification in 2027. The 2027 ceiling is the published 17,885 at any plan
inflation rate; room 5,885; base min(5,400, 5,885) = 5,400; s.58(2) = 5,400 +
324 + 72 = **5,796**. Growing the 2026 average instead (ceiling 17,295) would
have trimmed the base to 5,295 and returned 5,691, which is not what s.42(1)
prescribes.

## 5. Model inputs (section 2 of issue #98)

`PersonInput.cppComponents?: { base, firstAdditional, secondAdditional }`:
ANNUAL, today's dollars, as the age-65 entitlement, i.e. without the
s.46(3) to (6) claiming-age factor: the same basis as `cpp.amt`. The three must
add up to `cpp.amt` within half a cent. They are never derived, prorated,
defaulted, estimated or split from `cpp.amt`. When the record is absent on both
spouses, the component calculation is not called at all.

Validation (`validateCppComponentInput`, shared by engine and UI): each portion
finite and non-negative; sum consistent with `cpp.amt`. A conflict is reported
(`COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT`) and never reconciled.

## 6. Derivations (every value not entered by the user)

| Value | Derivation | Exactness |
|---|---|---|
| Deceased s.58(3), (3.1), (3.4) portions in year t | record × infFac(t) | Same basis as the legacy `deceasedBase65 = cpp.amt × infFac` (component `cpp.survivorIndexationBasis`, VERIFIED) |
| Survivor's own unadjusted portions in year t | record × infFac(t), no `cppFactor` | Same basis as `survOwnCppForS58` (component `cpp.survivorOwnPensionUnadjusted`, VERIFIED) |
| Survivor birth year | payableYear − survivor's age that year | The engine's whole-year age basis |
| Own-pension commencement year | birth year + ceil(`cpp.age`): the first year the engine pays the own pension | Follows from the engine's own timeline |
| Year survivor first qualified | startYear + (deceased `deathAge` − `curAge`): the first year the projection treats the spouse as deceased | The projection's own date of death, whole-year basis |
| Base ceiling year | later of the two years above | s.58(2)(c)(i)(B) |
| MPEA for the ceiling year | The average of the five YMPE values ending in that year (s.42(1)). 2026: (64,900 + 66,600 + 68,500 + 71,300 + 74,600) / 5 = 69,180. 2027 (published YMPE 76,700): 71,540. After 2027: each year without a published YMPE is first projected as 76,700 × (1 + plan inflation)^(year − 2027), and the five values are then averaged. An average is never grown, and a published YMPE always takes precedence over a projected one. Example, inflation 0: 2028 = (68,500 + 71,300 + 74,600 + 76,700 + 76,700) / 5 = 73,560 | 2026 published; later years use the engine's existing CPP indexation assumption (see below) |
| s.45(2) adjustment of the ceiling, ceiling year → t | × (1 + plan inflation)^(t − ceiling year) | Existing assumption |
| Flat rate (s.58(1.1)) | `ty.cppSurvFlat × infFac` | Existing rules value and basis, as the legacy path |
| Post-retirement disability benefit | Not modelled anywhere in the engine. The flat rate alone is used, and every under-65 result states this as a limitation (`POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED`) | Stated limitation (owner decision 2026-12-02) |

**Indexation: a disclosed planning approximation (owner decision
2026-12-02).** The owner accepts the plan inflation rate as an explicitly
disclosed approximation for a YMPE that has not been published and for the
Pension Index. Published figures always take precedence. Every result that
uses a projected value says so (`FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION`),
and the component stays APPROXIMATE. The engine indexes CPP
benefit amounts by the plan inflation rate (`infFac`). This path applies the
same rate both to project a future YMPE (and through it the MPEA, as a
rolling five-year average) and to the s.45(2) adjustment, so the ceiling in
year t is 25% × MPEA(ceiling year) × (1 + inflation)^(t − ceiling year). In law the YMPE
grows with average wages (s.18), not prices, and s.45(2) uses the Pension Index;
the plan inflation rate stands in for both. With `inflation: 0` (indexation
off) every term is constant.

## 7. Production call sites and projection impact

- `projection.ts`, step 3 (per-person income), inside `if (cppSurvEligible)` for
  a surviving spouse: when either spouse has `cppComponents`,
  `cppS58SurvivorForYear()` is called. If it returns `computed`, that amount is
  added to the survivor's `cppInc` **instead of** the legacy figure. Otherwise
  the legacy `cppSurvivorBenefit()` result is added exactly as before.
- `projection.ts`, VALID-1 block: `cpp.survivorS58Components` is engaged on rows
  where the component path ran; `cpp.survivorS58Fallback` where a record was
  present but the case fell back. The legacy `cppSurvivor` group is engaged only
  where the legacy figure is used, as before.
- Output impact: `row.cpp` (household CPP), and through it taxable income, tax,
  after-tax cash, withdrawals and every downstream figure for survivor years.

## 8. Claiming age, indexation and rounding

- Claiming age: the survivor's own portions enter s.58(2) without `cppFactor`;
  the pension actually paid (`rawCpp`) keeps it. Tested for a 70-starter, a
  67-starter (starts in the death year) and a 65-starter (started before).
- Indexation: section 6. Tested in indexed (2%) and indexation-off modes.
- Rounding: intermediate s.58 products are unrounded; the projection does not
  round CPP amounts at output either (unchanged engine behaviour). The
  statutory payment-rounding question is **unresolved** and not presented as
  settled.

## 9. Output (`ProjectionRow.cppSurvivorS58`)

Present only on rows where a surviving spouse is paid a survivor's pension and
a spouse has a component record. Each entry gives either the component result
(`branch`, `annualSurvivorPension`, `legacyAnnualSurvivorPension`,
`annualBaseCeiling`, `baseCeilingYear`, ledger) or the fallback
(`reasonCode`, `reason`, `legacyAnnualSurvivorPension`). Row validity reasons
carry `CPP_SURVIVOR_S58_COMPONENT_APPROXIMATE` or
`CPP_SURVIVOR_S58_COMPONENT_FALLBACK`, which the existing advice-gate
disclosure shows to the user.

## 10. Protected values

- `phase0-freeze.test.ts` unchanged and passing: all seven protected totals.
- Golden anchors and VERIFIED flags: no file holding them was edited.
- Byte-identity check (run during development, not committed): every fixture
  in `fixtures.ts`, as written and with a spouse death added, run through
  `projection()` and `runPlan()` on `main` and on this branch. The 16 outputs
  were identical (sha256 prefix `91d847d35e238b87` on both) after removing the
  two new, un-engaged registry entries from `componentStatuses`. Those two
  entries are the only difference: `componentStatuses` lists every registry
  component, so registering the new path necessarily adds them, with
  `engaged: false`.

## 11. Unsupported cases (fail closed, legacy figure, reason reported)

| Code | Case | Owner decision needed |
|---|---|---|
| `MISSING_COMPONENT_INPUTS` | One spouse has a record, the other does not | none (by design) |
| `INVALID_COMPONENT_INPUTS` | Non-finite or negative portion | none |
| `COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT` | Portions do not add up to `cpp.amt` | none |
| `OWN_RETIREMENT_PENSION_NOT_PAYABLE` | Own pension not yet payable: s.58(1), not s.58(2), applies | whether to replace the legacy s.58(1) figure (out of scope here) |
| `S46_5_DOWNWARD_ADJUSTMENT` | Own pension started before 65. s.46(5) then changes the retirement pension whenever s.58(2) reduces the survivor's pension. Consequence: **every under-65 s.58(2)(a) case is an early starter**, so branch (a) is reachable only in unit tests, not in production | method for s.46(5) |
| `QPP_NOT_MODELLED` | Province QC (not a selectable tax province today) | QPP workstream (spec §14.4) |
| `BASE_CEILING_YEAR_NOT_IN_RULES_DATA` | Ceiling year before 2026 (e.g. spouse died before the plan starts) | whether to add historical YMPE and Pension Index values |
| `S58_2_B`, `S58_2_D` | Own pension commenced before 1998, or 65+ survivor born before 1933 | method for (b) and (d) |
| `NEGATIVE_BASE_CEILING_ROOM` | Own unadjusted base above the ceiling | statutory reading (#53 §4.3) |

**s.80 agreements (stated limitation, owner decision 2026-12-02):** the plan
holds no data on international agreements, so they cannot be detected. The
component path does not assume that a client is unaffected. Every component
result carries `INTERNATIONAL_AGREEMENT_NOT_ASSESSED`, the row reports it, and
the advice-gate text says the limitations have not been confirmed for the
client.

### 11a. Limitations reported with every component result

`cppS58SurvivorForYear` returns `limitations` on every computed result and
`projection()` copies them to the row entry (`cppSurvivorS58[].limitations`).
The list is never empty.

| Code | When reported |
|---|---|
| `INTERNATIONAL_AGREEMENT_NOT_ASSESSED` | Always |
| `POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED` | Branch s.58(2)(a), survivor under 65 |
| `FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION` | The ceiling year has no published YMPE, the ceiling is carried forward under s.45(2), or the component amounts are indexed by the plan's inflation factor (infFac other than 1) |

The remaining statutory coverage gaps are tracked in issue #125. Completing
this supported calculation does not complete the CPP survivor methodology.

## 12. Parts of issue #98 not delivered, and why

1. **User-facing inputs (issue section 5) and draft persistence (section 2,
   "saved plans").** Plans reach the engine only through `normalizeDraft()` in
   `src/lib/planning/draft.ts`, which builds each `PersonInput` field by field
   and so drops any field it does not list. `PersonDraft` is also defined there.
   `draft.ts` is not in the issue's permitted-files list, so an input added to
   `PlanWizard.tsx` could not reach `projection()`, and adding a field that is
   silently dropped would mislead users. Not delivered. **Owner decision 1:**
   permit a pass-through change to `draft.ts` (add `cppComponents` to
   `PersonDraft`, `normalizePerson` and `draftFromInputs`); the UI fields can
   then reuse `validateCppComponentInput()`. Unsupported and advice-gated
   messaging is delivered through the existing advice-gate disclosure (section 9).
2. **Scenario and stored-scenario handling.** Scenario patches
   (`scenario-persist.ts`) never carry CPP amounts, so the stored schema does
   not change and existing saved scenarios load unchanged (covered by the
   existing scenario tests). `patchToDraft()` copies each person with a spread,
   so it would keep the record; the scenario run path then goes through
   `normalizeDraft()` and is subject to item 1.
3. **Help text on where a figure comes from.** No primary source read in this
   pass confirms where a client can find the three portions (for example, a
   Statement of Contributions). No such help text was written.

## 13. Owner decisions

Recorded on 2026-12-02, when the owner approved the implementation direction
subject to corrections before final ratification:

1. **User-facing inputs and the `draft.ts` pass-through** are separated into
   issue #124. They are not deferred indefinitely: the calculation must be
   reachable through the application with valid inputs and persistence.
2. **Published 2027 YMPE of $76,700 added**; the 2027 MPEA is 71,540 and the
   annual base ceiling 17,885 (sections 2, 4b and 6).
3. **Plan inflation accepted** as an explicitly disclosed planning
   approximation for an unpublished YMPE and for the Pension Index. Published
   figures always take precedence (section 6).
4. **International agreements, the post-retirement disability benefit and the
   other unsupported cases are explicit limitations.** No client is silently
   assumed to meet the supported-case requirements (sections 11 and 11a).
5. **APPROXIMATE status and every advice gate are preserved.**

Still open, tracked in issue #125: the s.46(5) method, s.58(2)(b) and (d),
negative ceiling room, ceiling years before 2026, statutory payment rounding,
and a confirmed numeric case for VERIFIED.

**Ratification (owner, 2026-12-02).** The specification amendment in
`docs/PROPOSAL-CPP-5-S58-2-SPEC-AMENDMENT.md` is ratified and applied to the
canonical specification in the same commit as this note: section 4.4, the two
rules-data records in section 13.2 and the three source rows in section 13.3,
with a revision-history row recording the decision. Two things differ from the
proposal text as applied, and neither changes an amount. The CRA page address,
written as a placeholder in the proposal, is written out in the `cpp.ympe`
record as the address cited in section 2 above. And the base sub-bullet of
section 4.4 states the ceiling on the annual basis the calculation uses (25%
of the MPEA: 17,295 for 2026, 17,885 for 2027) with a sentence saying every
amount on the path is annual, where the proposal quoted the Act's monthly
wording (25% of 1/12) beside annual component records; independent review of
the final candidate raised the mismatch. No status, anchor or VERIFIED flag
changed on ratification.
Merging the candidate still requires the owner's exact-SHA authorization
through the trusted gate.

## 14. Review requested

Independent statutory and methodology review is requested of sections 2 to 11,
the fixture derivations in sections 4, 4a and 4b, and the fail-closed
boundaries. No Service Canada-confirmed numeric case was available, which
remains a blocker to marking anything VERIFIED.
