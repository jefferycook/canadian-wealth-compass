# CPP-5: s.58(2) combined retirement + survivor's pension, implementation evidence (DRAFT)

Issue #98 (Backlog-Task-ID CWC-T-09). **Review class: FINANCIAL METHODOLOGY.**
This note supports a draft PR. It is **not** methodology approval. CPP-5 stays
**OPEN [C]** and the advice gate stays in place until the owner ratifies it.

## 1. What changed and what did not

- **Added:** `cppCombinedSurvivorPension()` in `src/lib/planning/benefits.ts`. It is a
  pure function that applies CPP Act s.58(2)(a) (under 65) and s.58(2)(c) (65+)
  one component at a time to typed monthly inputs.
- **Added:** `src/lib/planning/cpp-s58-2.test.ts`, with hand-derived fixtures F1 to F5
  (section 4).
- **Unchanged:** the legacy scalar `cppSurvivorBenefit()` and its
  `cppCombinedMax` ceiling, `projection()` (which still calls the legacy
  function), every golden anchor, every VERIFIED flag, the VALID-1 status entry
  and the canonical specification. No projected figure moves.
- **Why the function is not wired in:** issue #98 permits edits to
  `benefits.ts`, new test files and this note only. `projection.ts` is
  outside that list. The plan model also lacks the inputs s.58(2) needs
  (section 5). Wiring it in needs a separate owner decision.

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

## 5. Open items and blockers (owner input needed)

1. **Engine wiring.** `projection.ts` is outside issue #98's permitted files.
   `PersonInput` holds one scalar `cpp.amt`. It has no split into base, first
   additional and second additional portions. It has no survivor MPEA for the
   later year. It has no year when the survivor's pension became payable and no
   own-pension commencement year as distinct inputs. Any proxy for these, such
   as a fixed split of the scalar pension, would be a methodology choice. It
   needs owner approval and a separately scoped issue.
2. **Negative ceiling room.** Unresolved. The function fails closed.
3. **Rounding.** CPP Regulations s.62 governs only the annual s.45(2)
   adjustment. Rounding order for the s.58 products is unresolved. The function
   works unrounded.
4. **s.46(5).** When the survivor's pension "is at any time reduced from its full
   amount under subsection 58(2)", the downward claiming-age factor applies only
   to part of the *retirement* pension. That changes the survivor's own
   retirement pension, not the s.58(2) output. It is not implemented here.
5. **QPP / s.80 agreements.** s.58(2) is triggered by a retirement pension "under
   this Act or under a provincial pension plan". Interactions with the Quebec
   Pension Plan (QPP) and international agreements are not modelled.
6. **Official fixtures.** No Service Canada-confirmed numeric case was available.
   This remains a blocker to marking anything VERIFIED.

## 6. PROPOSED specification amendment (PROPOSAL ONLY, not normative)

> **PROPOSAL, not adopted.** This text is not part of
> `docs/CANONICAL-ENGINE-SPECIFICATION-v1.2-FINAL.md` and does not change it.
> It is offered for owner review.

*Proposed addition to §4.4 / §13.2a:* "When a survivor's pension and a CPP or
QPP retirement pension are both payable, the survivor's pension is computed
under CPP Act s.58(2).

Under 65, with the survivor's own pension commencing after 1997, s.58(2)(a)
applies. At 65 or over, for a survivor born after 1932 whose own pension
commenced after 1997, s.58(2)(c) applies.

The calculation runs separately for the base, first additional and second
additional components. The survivor's own portions are taken without the
claiming-age factor and indexed under s.45(2). Only the base component is
subject to the 25%-of-1/12-of-MPEA ceiling.

The published combined maximum (`cppCombinedMax`) is a cross-check, not the
applied rule. Branches (b) and (d), and negative ceiling room, are unsupported
and fail closed. The rule's status remains APPROXIMATE until it is wired into
the projection with owner-approved inputs and independently reviewed."

## 7. Review requested

Independent methodology review is requested, covering:

- the statutory reading in sections 2 and 3;
- the fixture derivations in section 4;
- the fail-closed boundaries.

After that review, the owner's decision is needed on section 5 item 1 (input
model and wiring) and on the section 6 proposal.
