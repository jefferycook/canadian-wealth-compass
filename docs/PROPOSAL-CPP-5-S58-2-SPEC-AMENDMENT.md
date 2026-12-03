# PROPOSAL: CPP-5 s.58(2) specification amendment (RATIFIED 2026-12-02, APPLIED)

> **Ratified by the owner on 2026-12-02 and applied.** The three edits below
> were applied to `docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md` in the
> same commit that records the ratification. The canonical specification is the
> normative text; this file is kept as the record of what was ratified.
> Two things differ from the text below, and neither changes an amount:
> 1. In Edit 2 the placeholder `<canada.ca page>` is written out as the CRA
>    page address cited in the evidence file.
> 2. In Edit 1 the base sub-bullet quoted the Act's monthly ceiling ("25% of
>    1/12 of the Maximum Pensionable Earnings Average") next to component
>    records that are annual. Independent review of the final candidate
>    pointed out that the two do not combine as written. The specification
>    states the annual ceiling the calculation uses, 25% of that average
>    (17,295 for 2026 and 17,885 for 2027, the figures the owner confirmed),
>    notes the Act's monthly wording, and adds one sentence saying that every
>    amount on the path is annual.
> Issue #98 (CWC-T-09). Evidence: `docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md`.

The instruction as ratified: apply the three edits below verbatim, in one
commit that also records the ratification. Nothing here changes a VERIFIED
flag; the new component stays APPROXIMATE until separately verified.

## Edit 1: §4.4, replace the bullet beginning "**Scope: the age rule above is s.58(1) only (Erratum 6).**"

Replace that whole bullet with:

> - **Scope: the age rule above is s.58(1) only (Erratum 6).** s.58(1) sets the
>   amount for a survivor to whom **no retirement pension is payable**. Where the
>   survivor also receives a retirement pension, **s.58(2)** governs, and it is
>   not split at the 2019 date.
> - **s.58(2) component calculation (CPP-5).** When both spouses carry an
>   explicit CPP component record (`PersonInput.cppComponents`: base, first
>   additional and second additional portions, annual, age-65 basis, adding up to
>   `cpp.amt`), and the case is supported, the survivor's pension is computed
>   under s.58(2)(c) (65+) or s.58(2)(a) (under 65), one component at a time:
>   - entitlement E_k = 60% (65+) or 37.5% (under 65) of the deceased's portion
>     k under s.58(3), (3.1), (3.4), taken as the record × the projection's
>     inflation factor;
>   - offset O_k = the lesser of 40% of E_k and 40% of the survivor's own
>     portion k under s.46(1)(a), (b), (c), **without** the s.46(3) to (6)
>     claiming-age factor and adjusted per s.45(2) (the record × the inflation
>     factor);
>   - base: the lesser of E − O and (ceiling − own base), where the ceiling is
>     25% of 1/12 of the Maximum Pensionable Earnings Average (s.42(1)) for the
>     later of the year the survivor first qualified and the year the survivor's
>     own pension commenced, adjusted per s.45(2) from that year;
>   - first and second additional: E − O, with no ceiling;
>   - under 65 only: plus the flat rate (s.58(1.1)) or, if greater, the
>     post-retirement disability benefit, outside the base minimum.
>   All intermediate products are unrounded. The pension actually paid to the
>   survivor keeps its own claiming-age factor. The published combined maximum
>   (`cppCombinedMax`) is a cross-check only and is never applied on this path.
> - **Fail-closed cases.** The component path declines, and the existing
>   `cppCombinedMax − ownCpp` placeholder (APPROXIMATE, advice-gated) runs with
>   the specific reason reported, when: either record is missing, invalid or does
>   not add up to `cpp.amt`; the survivor's own pension is not yet payable
>   (s.58(1) applies); the own pension started before 65 (s.46(5)); the
>   province is QC (QPP); the ceiling year precedes published rules data;
>   s.58(2)(b) or (d) applies; or the ceiling room is negative.
> - **Planning approximation.** A YMPE that has not been published, and the
>   Pension Index adjustment under s.45(2), are projected at the plan inflation
>   rate. This is a disclosed planning approximation; a published figure is
>   always used where one exists.
> - **Limitations, stated with every result.** The plan cannot confirm that a
>   client is unaffected by an international social security agreement (s.80)
>   or, under 65, by a post-retirement disability benefit. The component path
>   never assumes so: each result lists its limitations
>   (`INTERNATIONAL_AGREEMENT_NOT_ASSESSED`,
>   `POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED`,
>   `FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION`) and the projection reports them
>   with the year.
> - **Status.** Component `cpp.survivorS58Components` is **APPROXIMATE** and
>   blocks advice and automatic selection until a Service Canada-confirmed case
>   or independent statutory verification supports VERIFIED. The legacy
>   placeholder remains **OPEN [C]** for every plan without component records.
>
> **Tests (additional):** F1 to F5 and the under-65 binding-ceiling and
> fractional-cent fixtures (`cpp-s58-2.test.ts`); deferrer, starts-in-death-year,
> binding-ceiling, crossing-65 and every fallback case through `projection()`
> (`cpp-s58-2.projection.test.ts`); a plan without records is unchanged.

Also in §4.4, replace the "Subtle caveat [A]" bullet's last sentence ("The
combined-max interaction with the survivor's *own* enhanced/deferred pension is
approximate.") with:

> Without component records, the combined-max interaction with the survivor's
> *own* enhanced/deferred pension is approximate; with them, s.58(2) applies as
> above.

## Edit 2: §13.2, insert after the `RuleRecord { … }` code block

> **CPP-5 rules-data records (s.58(2)).** Two published-value records feed the
> component path, each in the `RuleRecord` shape:
>
> ```
> { jurisdiction: "FED", domain: "benefit", key: "cpp.ympe",
>   effective: { fromYear: 2022, toYear: 2027 },
>   value: { 2022: 64900, 2023: 66600, 2024: 68500, 2025: 71300, 2026: 74600,
>            2027: 76700 },
>   source: { title: "CPP contribution rates, maximums and exemptions",
>             publisher: "Canada Revenue Agency", url: <canada.ca page>, tier: 1 },
>   verifiedDate: "2026-12-02", status: "VERIFIED",
>   notes: "Published values only; no year is estimated." }
>
> { jurisdiction: "FED", domain: "benefit", key: "cpp.mpea",
>   effective: { fromYear: 2026, toYear: 2027 },
>   value: "average of cpp.ympe for the year and the four previous years (s.42(1))",
>   source: { title: "Canada Pension Plan, s.42(1)", publisher: "Justice Laws",
>             url: "https://laws-lois.justice.gc.ca/eng/acts/C-8/section-42.html", tier: 1 },
>   verifiedDate: "2026-12-02", status: "VERIFIED",
>   notes: "2026 = 69,180; 2027 = 71,540. For a later year, each YMPE not yet
>           published is projected from the latest published YMPE at the plan
>           inflation rate and the five values are then averaged; the average is
>           never grown and a published YMPE always takes precedence
>           (APPROXIMATE, flagged through taxYear/cpp.survivorS58Components)." }
> ```
>
> The flat rate continues to come from the existing `cppSurvFlat` record.

## Edit 3: §13.3, append rows to the source table

> | CPP s.58(2)(a) and (c): component-by-component survivor's pension, 40% offsets, base-only MPEA ceiling, flat rate outside the base minimum | Canada Pension Plan s.58(2), (3), (3.1), (3.4); s.46(1), (5); s.45(2), Justice Laws (current to 2026-11-12) | Dec 2026 |
> | Maximum Pensionable Earnings Average = average of YMPE for the year and the four previous years (after 1998, born after 1932) | Canada Pension Plan s.42(1), Justice Laws | Dec 2026 |
> | YMPE 2022 $64,900; 2023 $66,600; 2024 $68,500; 2025 $71,300; 2026 $74,600; 2027 $76,700 | CRA, CPP contribution rates, maximums and exemptions | Dec 2026 |

## Owner decisions recorded, and what stays open

Recorded 2026-12-02: the 2027 YMPE of $76,700 is added; plan inflation is
accepted as a disclosed planning approximation for unpublished values, with
published figures taking precedence; international agreements, the
post-retirement disability benefit and the other unsupported cases are explicit
limitations; APPROXIMATE status and every advice gate are preserved; the
user-facing inputs and the draft pass-through move to issue #124.

Ratification (owner, 2026-12-02) completes the **supported** s.58(2)
calculation. It does not complete the CPP survivor methodology. The remaining statutory
coverage gaps (s.46(5), s.58(2)(b) and (d), negative ceiling room, ceiling
years before 2026, payment rounding, and a confirmed numeric case for VERIFIED)
are tracked in issue #125.
