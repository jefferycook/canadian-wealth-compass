/**
 * CPP and OAS timing, and the statutory CPP survivor's pension.
 *
 * Ported verbatim from the verified original engine. Pure functions.
 */

import type { TaxYear } from "./taxYears";

/**
 * CPP adjustment relative to the age-65 amount:
 * -0.6%/month taken early (minimum age 60), +0.7%/month deferred (maximum 70).
 */
export function cppFactor(startAge: number): number {
  const a = Math.max(60, Math.min(70, startAge || 65));
  const m = (a - 65) * 12;
  return 1 + m * (a < 65 ? 0.006 : 0.007);
}

/**
 * OAS adjustment relative to the age-65 amount:
 * +0.6%/month deferred, to a maximum of +36% at 70. OAS cannot start before 65.
 */
export function oasFactor(startAge: number): number {
  const a = Math.max(65, Math.min(70, startAge || 65));
  return 1 + Math.max(0, a - 65) * 12 * 0.006;
}

/**
 * Last calendar year for which the pre-2019 survivor age rule applies. CPP Act
 * s.44(1)(d)(i) ("before 2019") and s.58(1)(a) ("any month before January
 * 2019") versus s.44(1)(d)(ii) ("after 2018") and s.58(1)(a.1) ("any month
 * after December 2018"). The boundary falls on a calendar-year edge, so an
 * annual model represents it exactly.
 */
export const CPP_SURVIVOR_LEGACY_AGE_RULE_LAST_YEAR = 2018;

/**
 * Statutory CPP survivor's pension, based on the DECEASED'S calculated
 * retirement pension at 65 (not the amount they actually received after any
 * early/late adjustment):
 *
 *  - survivor 65+      -> 60% of it (CPP Act s.58(1)(b))
 *  - survivor under 65 -> flat-rate portion + 37.5% of it
 *
 * Payable year matters for an under-45 survivor:
 *
 *  - Payable AFTER 2018 (s.44(1)(d)(ii), s.58(1)(a.1)): survivor age alone
 *    neither excludes nor reduces the pension. Every projection year the
 *    engine models (base year 2026 onward) is in this regime.
 *  - Payable BEFORE 2019 (s.44(1)(d)(i), s.58(1)(a)) — historical rule,
 *    preserved for historical payable years only, assuming no dependent
 *    children and no disability: survivor under 35 -> none; survivor 35-44 ->
 *    reduced by 1/120 for each month under 45. Legacy approximation: the
 *    statute measures age at the contributor's death; this uses `survAge`.
 *
 * The result is capped at the published survivor maximum, then capped again so
 * that the survivor's pension plus their own retirement pension does not exceed
 * the combined maximum.
 *
 * @param deceasedBase65 The deceased's age-65 CPP entitlement, inflated to the year.
 * @param survAge        The survivor's age.
 * @param survOwnCpp     The survivor's own CPP retirement pension that year.
 * @param infFac         Cumulative inflation factor, applied to the statutory caps.
 * @param ty             Tax-year parameters (flat rate and survivor/combined caps).
 * @param payableYear    Calendar year for which the pension is payable. Defaults
 *                       to `ty.year`. Years up to {@link CPP_SURVIVOR_LEGACY_AGE_RULE_LAST_YEAR}
 *                       apply the pre-2019 age rule; later years do not.
 */
export function cppSurvivorBenefit(
  deceasedBase65: number,
  survAge: number,
  survOwnCpp: number,
  infFac: number,
  ty: TaxYear,
  payableYear: number = ty.year,
): number {
  if (!(deceasedBase65 > 0)) return 0;

  let b: number;
  if (survAge >= 65) {
    b = deceasedBase65 * 0.6;
  } else {
    b = ty.cppSurvFlat * infFac + deceasedBase65 * 0.375;
    if (payableYear <= CPP_SURVIVOR_LEGACY_AGE_RULE_LAST_YEAR) {
      // Pre-2019 only (s.44(1)(d)(i), s.58(1)(a)): no pension under 35, and a
      // 1/120 reduction for each month under 45.
      if (survAge < 35) return 0;
      if (survAge < 45) b *= Math.max(0, (survAge - 35) * 12) / 120;
    }
  }

  b = Math.min(b, (survAge >= 65 ? ty.cppSurvMax65 : ty.cppSurvMaxU65) * infFac);
  // Combined-benefit ceiling
  b = Math.min(b, Math.max(0, ty.cppCombinedMax * infFac - survOwnCpp));
  return Math.max(0, b);
}

/* ------------------------------------------------------------------------- *
 * CPP-5 (issue #98): s.58(2) combined retirement + survivor's pension,
 * component by component.
 *
 * DRAFT — FINANCIAL METHODOLOGY UNDER REVIEW. Not wired into `projection()`.
 * The live projection still calls the legacy scalar `cppSurvivorBenefit`
 * (APPROXIMATE, advice-gated). Wiring this function in needs per-component
 * inputs the plan model does not hold today (see
 * docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md) and separate owner approval.
 *
 * Statute: Canada Pension Plan, R.S.C. 1985, c. C-8, s.58(2)(a) and (c), read
 * with s.46(1) and s.45(2). Justice Laws text "current to 2026-11-12" read
 * directly on 2026-12-01.
 *
 * All amounts are MONTHLY and unrounded. Rounding of intermediate s.58
 * products is not prescribed by CPP Regulations s.62 (which governs only the
 * annual s.45(2) adjustment) and is left to the caller / an open question.
 * ------------------------------------------------------------------------- */

/** The three statutory components of a CPP retirement pension, s.46(1)(a)-(c). */
export interface CppComponentAmounts {
  /** Base portion: s.46(1)(a) (25% of AMPE); deceased side s.58(3). */
  base: number;
  /** First additional portion: s.46(1)(b) (8.33% of FAMPE); deceased side s.58(3.1). */
  firstAdditional: number;
  /** Second additional portion: s.46(1)(c) (33.33% of SAMPE); deceased side s.58(3.4). */
  secondAdditional: number;
}

export type CppComponent = keyof CppComponentAmounts;

const CPP_COMPONENTS: readonly CppComponent[] = ["base", "firstAdditional", "secondAdditional"];

export interface CppCombinedSurvivorInput {
  /** Survivor's age (whole years attained) for the month being calculated. */
  survivorAge: number;
  /** Survivor's year of birth. s.58(2)(c) requires born after December 31, 1932. */
  survivorBirthYear: number;
  /**
   * Year the survivor's OWN retirement pension commenced to be payable. This,
   * not the survivor-pension start, selects s.58(2)(a)/(c) (after 1997) versus
   * (b)/(d).
   */
  ownRetirementCommencementYear: number;
  /**
   * The deceased contributor's retirement-pension portions as defined by
   * s.58(3), (3.1) and (3.4) — already carrying the Pension Index ratios those
   * subsections prescribe. NOT the amount the deceased actually received.
   */
  deceasedPortions: CppComponentAmounts;
  /**
   * The survivor's own retirement-pension portions under s.46(1)(a), (b), (c)
   * WITHOUT regard to s.46(3)-(6) (base) / s.46(3.1)-(6) (additional) — i.e.
   * with no early/late claiming-age factor — adjusted per s.45(2). Passing an
   * amount multiplied by `cppFactor()` is a methodology error.
   */
  survivorOwnUnadjustedPortions: CppComponentAmounts;
  /**
   * The base-portion ceiling: "a benefit of 25% of 1/12 of the survivor's
   * Maximum Pensionable Earnings Average for the later of the year in which
   * the survivor first became qualified to receive the survivor's pension and
   * the year in which the survivor's retirement pension commenced to be
   * payable, adjusted in accordance with subsection 45(2) as if the benefit
   * had commenced to be payable in [that later year]" — s.58(2)(a)(i)(B)(II)
   * and s.58(2)(c)(i)(B).
   */
  survivorBaseCeiling: number;
  /** Monthly flat rate benefit, s.58(1.1). Used only under 65 (s.58(2)(a)). */
  flatRate: number;
  /**
   * Monthly post-retirement disability benefit payable to the survivor, if any.
   * Under 65, s.58(2)(a)(i)(A) uses the greater of this and the flat rate.
   */
  postRetirementDisabilityBenefit?: number;
  /**
   * Optional published "combined survivor's and retirement pension" maximum
   * (monthly). CROSS-CHECK ONLY: it never changes the result.
   */
  combinedMaxCrossCheck?: number;
}

export interface CppCombinedSurvivorComponentLedger {
  /** A (65+, 60%) or C (under 65, 37.5%) of the deceased's portion. */
  entitlement: number;
  /** 40% of the entitlement — the first limb of B / D. */
  fortyPctOfEntitlement: number;
  /** 40% of the survivor's own unadjusted portion — the second limb of B / D. */
  fortyPctOfOwn: number;
  /** B / D = lesser of the two limbs. */
  offset: number;
  /** A − B / C − D. */
  afterOffset: number;
  /** The component's contribution to the survivor's pension (base may be ceiling-limited). */
  amount: number;
}

export type CppCombinedSurvivorResult =
  | {
      status: "computed";
      branch: "s58(2)(a)" | "s58(2)(c)";
      /** Monthly survivor's pension payable under s.58(2). */
      survivorPension: number;
      components: Record<CppComponent, CppCombinedSurvivorComponentLedger>;
      /** Flat-rate term under 65 (greater of flat rate and PRDB); 0 at 65+. */
      flatRateTerm: number;
      /** survivorBaseCeiling − survivor's own unadjusted base portion. */
      baseCeilingRoom: number;
      /** How far the base ceiling pulled the base component below A − B / C − D. */
      baseCeilingTrim: number;
      crossCheck: {
        combinedMax: number | null;
        /** survivorPension + survivor's own unadjusted total. */
        survivorPlusOwnUnadjusted: number;
        /** True when the total exceeds the published combined maximum (informational). */
        exceedsCombinedMax: boolean | null;
      };
    }
  | {
      status: "unsupported";
      branch: "s58(2)(b)" | "s58(2)(d)" | "invalid-input" | "negative-base-ceiling-room";
      reason: string;
    };

function finiteNonNegative(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x) && x >= 0;
}

/**
 * Survivor's pension where a retirement pension is also payable to the
 * survivor — CPP Act s.58(2)(a) (under 65) and s.58(2)(c) (65+), component by
 * component. Fails closed (`status: "unsupported"`) for branches (b) and (d),
 * invalid inputs, and the unresolved negative-ceiling-room case.
 *
 * s.58(2)(c), for each component k (A_k = 60% of deceased portion k):
 *   B_k = min(0.4·A_k, 0.4·own_k)
 *   base             = min(A_base − B_base, ceiling − own_base)
 *   firstAdditional  = A_1 − B_1         (no ceiling)
 *   secondAdditional = A_2 − B_2         (no ceiling)
 *
 * s.58(2)(a) has the same shape with C_k = 37.5% of deceased portion k and
 * D_k in place of A_k/B_k, plus the flat rate benefit (or, if greater, the
 * post-retirement disability benefit) added outside the base minimum.
 *
 * `combinedMaxCrossCheck` is reported, never applied.
 */
export function cppCombinedSurvivorPension(
  input: CppCombinedSurvivorInput,
): CppCombinedSurvivorResult {
  const {
    survivorAge,
    survivorBirthYear,
    ownRetirementCommencementYear,
    deceasedPortions,
    survivorOwnUnadjustedPortions,
    survivorBaseCeiling,
    flatRate,
    postRetirementDisabilityBenefit = 0,
    combinedMaxCrossCheck,
  } = input;

  const numericInputs: unknown[] = [
    survivorAge,
    survivorBaseCeiling,
    flatRate,
    postRetirementDisabilityBenefit,
    ...CPP_COMPONENTS.map((k) => deceasedPortions?.[k]),
    ...CPP_COMPONENTS.map((k) => survivorOwnUnadjustedPortions?.[k]),
  ];
  if (
    !numericInputs.every(finiteNonNegative) ||
    !Number.isInteger(survivorBirthYear) ||
    !Number.isInteger(ownRetirementCommencementYear) ||
    (combinedMaxCrossCheck !== undefined && !finiteNonNegative(combinedMaxCrossCheck))
  ) {
    return {
      status: "unsupported",
      branch: "invalid-input",
      reason: "every amount must be a finite non-negative number and years must be integers",
    };
  }

  const reached65 = survivorAge >= 65;
  if (ownRetirementCommencementYear <= 1997) {
    return reached65
      ? {
          status: "unsupported",
          branch: "s58(2)(d)",
          reason: "65+ survivor whose own retirement pension commenced before 1998",
        }
      : {
          status: "unsupported",
          branch: "s58(2)(b)",
          reason: "under-65 survivor whose own retirement pension commenced before 1998",
        };
  }
  if (reached65 && survivorBirthYear <= 1932) {
    return {
      status: "unsupported",
      branch: "s58(2)(d)",
      reason: "65+ survivor born before 1933",
    };
  }

  const baseCeilingRoom = survivorBaseCeiling - survivorOwnUnadjustedPortions.base;
  if (baseCeilingRoom < 0) {
    // The statute's "amount that, when added to [own base], is equal to" the
    // ceiling would be negative here. Whether a valid contribution history can
    // produce this, and how it is then applied, is unresolved (CPP-5 open item
    // 1). Fail closed rather than clamp.
    return {
      status: "unsupported",
      branch: "negative-base-ceiling-room",
      reason: "survivor's own unadjusted base portion exceeds the s.58(2) base ceiling",
    };
  }

  const entitlementRate = reached65 ? 0.6 : 0.375;
  const components = {} as Record<CppComponent, CppCombinedSurvivorComponentLedger>;
  for (const k of CPP_COMPONENTS) {
    const entitlement = entitlementRate * deceasedPortions[k];
    const fortyPctOfEntitlement = 0.4 * entitlement;
    const fortyPctOfOwn = 0.4 * survivorOwnUnadjustedPortions[k];
    const offset = Math.min(fortyPctOfEntitlement, fortyPctOfOwn);
    const afterOffset = entitlement - offset;
    const amount = k === "base" ? Math.min(afterOffset, baseCeilingRoom) : afterOffset;
    components[k] = {
      entitlement,
      fortyPctOfEntitlement,
      fortyPctOfOwn,
      offset,
      afterOffset,
      amount,
    };
  }

  const flatRateTerm = reached65 ? 0 : Math.max(flatRate, postRetirementDisabilityBenefit);
  const survivorPension =
    flatRateTerm +
    components.base.amount +
    components.firstAdditional.amount +
    components.secondAdditional.amount;

  const ownTotal = CPP_COMPONENTS.reduce((s, k) => s + survivorOwnUnadjustedPortions[k], 0);
  const survivorPlusOwnUnadjusted = survivorPension + ownTotal;
  const combinedMax = combinedMaxCrossCheck ?? null;

  return {
    status: "computed",
    branch: reached65 ? "s58(2)(c)" : "s58(2)(a)",
    survivorPension,
    components,
    flatRateTerm,
    baseCeilingRoom,
    baseCeilingTrim: components.base.afterOffset - components.base.amount,
    crossCheck: {
      combinedMax,
      survivorPlusOwnUnadjusted,
      exceedsCombinedMax: combinedMax === null ? null : survivorPlusOwnUnadjusted > combinedMax,
    },
  };
}
