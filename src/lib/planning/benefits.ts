/**
 * CPP and OAS timing, and the statutory CPP survivor's pension.
 *
 * Ported verbatim from the verified original engine. Pure functions.
 */

import {
  CPP_YMPE_PUBLISHED,
  cppMpea,
  cppMpeaPublished,
  LATEST_TAX_YEAR,
  type TaxYear,
} from "./taxYears";
import type {
  BenefitInput,
  CppComponentInput,
  CppS58Limitation,
  CppS58UnsupportedCode,
} from "./types";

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
 * FINANCIAL METHODOLOGY. Supported calculation ratified by the owner on
 * 2026-12-02 (specification section 4.4, Amendment CPP-5); status APPROXIMATE.
 * Reached from `projection()` only through `cppS58SurvivorForYear` below, and
 * only when explicit CPP component records are supplied; otherwise the legacy
 * scalar `cppSurvivorBenefit` (APPROXIMATE, advice-gated) runs unchanged. The
 * path is registered as `cpp.survivorS58Components` and blocks advice and
 * automatic selection until it is separately verified. Ratification does not
 * lift that gate (see docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md).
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
   * s.58(3), (3.1) and (3.4), already carrying the Pension Index ratios those
   * subsections prescribe. NOT the amount the deceased actually received.
   */
  deceasedPortions: CppComponentAmounts;
  /**
   * The survivor's own retirement-pension portions under s.46(1)(a), (b), (c)
   * WITHOUT regard to s.46(3)-(6) (base) / s.46(3.1)-(6) (additional), that
   * is, with no early/late claiming-age factor, adjusted per s.45(2). Passing an
   * amount multiplied by `cppFactor()` is a methodology error.
   */
  survivorOwnUnadjustedPortions: CppComponentAmounts;
  /**
   * The base-portion ceiling: "a benefit of 25% of 1/12 of the survivor's
   * Maximum Pensionable Earnings Average for the later of the year in which
   * the survivor first became qualified to receive the survivor's pension and
   * the year in which the survivor's retirement pension commenced to be
   * payable, adjusted in accordance with subsection 45(2) as if the benefit
   * had commenced to be payable in [that later year]": s.58(2)(a)(i)(B)(II)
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
  /** 40% of the entitlement: the first limb of B / D. */
  fortyPctOfEntitlement: number;
  /** 40% of the survivor's own unadjusted portion: the second limb of B / D. */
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
 * survivor: CPP Act s.58(2)(a) (under 65) and s.58(2)(c) (65+), component by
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

/* ------------------------------------------------------------------------- *
 * CPP-5 (issue #98): production adapter for the s.58(2) component path.
 *
 * FINANCIAL METHODOLOGY, ratified by the owner on 2026-12-02 as APPROXIMATE
 * and still advice-gated. `projection()` calls this only
 * when at least one spouse carries an explicit `cppComponents` record. Every
 * case it does not support is returned as `unsupported` with a named code, and
 * the caller then runs the legacy `cppSurvivorBenefit` exactly as before.
 * See docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md.
 * ------------------------------------------------------------------------- */

/** Half a cent: the component record must add up to `cpp.amt` to the cent. */
export const CPP_COMPONENT_SUM_TOLERANCE = 0.005;

export type CppComponentValidation =
  | { ok: true }
  | {
      ok: false;
      code: "INVALID_COMPONENT_INPUTS" | "COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT";
      message: string;
    };

/**
 * Validate one person's CPP component record against their CPP amount. Every
 * portion must be finite and non-negative and the three must add up to
 * `cppAmt` (annual, age-65 basis). A conflict is reported, never reconciled.
 * Shared by the engine and the plan-entry UI.
 */
export function validateCppComponentInput(
  rec: CppComponentInput,
  cppAmt: number,
): CppComponentValidation {
  const parts = [rec?.base, rec?.firstAdditional, rec?.secondAdditional];
  if (!parts.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)) {
    return {
      ok: false,
      code: "INVALID_COMPONENT_INPUTS",
      message: "Each CPP portion must be a number of zero or more.",
    };
  }
  if (!(typeof cppAmt === "number" && Number.isFinite(cppAmt))) {
    return {
      ok: false,
      code: "INVALID_COMPONENT_INPUTS",
      message: "The CPP amount at 65 must be entered before its portions.",
    };
  }
  const sum = rec.base + rec.firstAdditional + rec.secondAdditional;
  if (Math.abs(sum - cppAmt) > CPP_COMPONENT_SUM_TOLERANCE) {
    return {
      ok: false,
      code: "COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT",
      message:
        "The base, first additional and second additional portions must add up to " +
        "the CPP amount at 65. Correct one of the figures; nothing is adjusted automatically.",
    };
  }
  return { ok: true };
}

/** Person data the s.58(2) adapter reads. */
export interface CppS58Person {
  cpp: BenefitInput;
  cppComponents?: CppComponentInput | null;
}

export interface CppS58YearContext {
  survivor: CppS58Person;
  deceased: CppS58Person;
  /** Survivor's whole-year age in the payment year (engine age basis). */
  survivorAge: number;
  /** Calendar year for which the survivor's pension is payable. */
  payableYear: number;
  /** First year the projection treats the contributor as deceased. */
  qualificationYear: number;
  /** Projection inflation factor for `payableYear` (the existing s.45(2) basis). */
  infFac: number;
  /** Plan inflation rate: the engine's existing CPP indexation assumption. */
  inflation: number;
  provinceKey: string;
  ty: TaxYear;
}

export type CppS58YearResult =
  | {
      status: "computed";
      branch: "s58(2)(a)" | "s58(2)(c)";
      annualSurvivorPension: number;
      annualBaseCeiling: number;
      baseCeilingYear: number;
      ledger: {
        base: number;
        firstAdditional: number;
        secondAdditional: number;
        flatRateTerm: number;
        baseCeilingTrim: number;
      };
      /** Stated limitations of this result; never empty (see below). */
      limitations: CppS58Limitation[];
    }
  | { status: "unsupported"; code: CppS58UnsupportedCode; reason: string };

/**
 * Limitations of every s.58(2) component result (owner decision 2026-12-02).
 * The plan holds nothing that could confirm these for an individual, so the
 * result is never presented as if the client were known to meet them: each
 * computed result carries the list and the row reports it.
 */
export const CPP_S58_LIMITATIONS: Readonly<Record<CppS58Limitation["code"], string>> = {
  INTERNATIONAL_AGREEMENT_NOT_ASSESSED:
    "The plan holds no information on international social security agreements " +
    "(CPP Act s.80 and the agreements made under it). An agreement can change " +
    "entitlement or the amounts used. This figure applies only if none affects " +
    "either spouse, which has not been confirmed.",
  POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED:
    "A post-retirement disability benefit is not modelled. For a survivor under " +
    "65, s.58(2)(a) uses the greater of the flat rate and that benefit; this " +
    "figure uses the flat rate alone.",
  FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION:
    "A Year's Maximum Pensionable Earnings that has not been published, and the " +
    "s.45(2) Pension Index adjustment, are projected at the plan inflation rate. " +
    "This is a planning approximation; a published figure is always used where " +
    "one exists.",
};

function cppS58Limitations(
  branch: "s58(2)(a)" | "s58(2)(c)",
  usesProjectedValues: boolean,
): CppS58Limitation[] {
  const codes: CppS58Limitation["code"][] = ["INTERNATIONAL_AGREEMENT_NOT_ASSESSED"];
  if (branch === "s58(2)(a)") codes.push("POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED");
  if (usesProjectedValues) codes.push("FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION");
  return codes.map((code) => ({ code, detail: CPP_S58_LIMITATIONS[code] }));
}

const unsupported = (code: CppS58UnsupportedCode, reason: string): CppS58YearResult => ({
  status: "unsupported",
  code,
  reason,
});

/**
 * Annual s.58(2)(a)/(c) survivor's pension for one payment year, or a named
 * unsupported reason. Amounts are annual (12 x monthly: every s.58(2) term is
 * linear or a minimum of linear terms, so the annual result is exactly 12x the
 * monthly one) and unrounded.
 *
 * Basis (all derivations are listed in the evidence file):
 *  - deceased portions: record x infFac, the same s.58(3) basis the verified
 *    legacy path uses for `deceasedBase65`;
 *  - survivor's own portions: record x infFac, no claiming-age factor (s.58(2)
 *    "without regard to subsections 46(3) to (6)", adjusted per s.45(2)), the
 *    same basis as the verified `survOwnCppForS58`;
 *  - own-pension commencement year: the first year the engine pays it,
 *    payableYear - survivorAge + ceil(cpp.age);
 *  - base ceiling: 25% of the MPEA for the ceiling year, the average of the
 *    five YMPE values ending in that year (s.42(1)). A year with no published
 *    YMPE is projected at the plan inflation rate before averaging, and the
 *    s.45(2) adjustment uses the same rate (the engine's existing CPP
 *    indexation assumption);
 *  - flat rate: `ty.cppSurvFlat x infFac`, as the legacy path; no
 *    post-retirement disability benefit is modelled anywhere in the engine.
 */
export function cppS58SurvivorForYear(ctx: CppS58YearContext): CppS58YearResult {
  const { survivor, deceased, survivorAge, payableYear, qualificationYear, infFac, inflation } =
    ctx;
  const sRec = survivor.cppComponents;
  const dRec = deceased.cppComponents;
  if (!sRec || !dRec) {
    return unsupported(
      "MISSING_COMPONENT_INPUTS",
      `CPP component amounts are missing for the ${!sRec ? "surviving" : "deceased"} spouse.`,
    );
  }
  for (const [who, rec, amt] of [
    ["surviving", sRec, survivor.cpp.amt],
    ["deceased", dRec, deceased.cpp.amt],
  ] as const) {
    const v = validateCppComponentInput(rec, amt);
    if (!v.ok) return unsupported(v.code, `${v.message} (${who} spouse)`);
  }
  if (ctx.provinceKey === "QC") {
    return unsupported(
      "QPP_NOT_MODELLED",
      "Quebec Pension Plan interactions with s.58(2) are not modelled.",
    );
  }
  const ownPayable = survivorAge >= survivor.cpp.age && survivor.cpp.amt > 0;
  if (!ownPayable) {
    return unsupported(
      "OWN_RETIREMENT_PENSION_NOT_PAYABLE",
      "The survivor's own retirement pension is not yet payable, so s.58(2) does not apply; " +
        "the s.58(1) amount comes from the existing calculation.",
    );
  }
  if (cppFactor(survivor.cpp.age) < 1) {
    return unsupported(
      "S46_5_DOWNWARD_ADJUSTMENT",
      "The survivor's own pension started before 65. CPP Act s.46(5) then changes how the " +
        "early-start reduction applies to that pension when the survivor's pension is reduced " +
        "under s.58(2); that interaction is not modelled.",
    );
  }

  const birthYear = payableYear - survivorAge;
  const commencementYear = birthYear + Math.ceil(survivor.cpp.age);
  const baseCeilingYear = Math.max(qualificationYear, commencementYear);
  const publishedYear = LATEST_TAX_YEAR;
  const publishedMpea = cppMpeaPublished(publishedYear);
  if (publishedMpea == null || baseCeilingYear < publishedYear) {
    return unsupported(
      "BASE_CEILING_YEAR_NOT_IN_RULES_DATA",
      `The base-portion ceiling year ${baseCeilingYear} precedes the published rules data ` +
        `(${publishedYear}); the Pension Index history needed to adjust it is not held.`,
    );
  }
  // MPEA for the ceiling year under s.42(1): the average of the five YMPE
  // values ending in that year, a year without a published YMPE being
  // projected at the plan inflation rate BEFORE averaging. Then s.45(2)-
  // adjusted from the ceiling year to the payable year.
  const mpeaCeilingYear = cppMpea(baseCeilingYear, inflation);
  if (mpeaCeilingYear == null) {
    return unsupported(
      "BASE_CEILING_YEAR_NOT_IN_RULES_DATA",
      `The Maximum Pensionable Earnings Average for ${baseCeilingYear} cannot be formed ` +
        "from the YMPE values held in rules data.",
    );
  }
  const annualBaseCeiling =
    0.25 * mpeaCeilingYear * Math.pow(1 + inflation, payableYear - baseCeilingYear);

  const scale = (r: CppComponentInput) => ({
    base: r.base * infFac,
    firstAdditional: r.firstAdditional * infFac,
    secondAdditional: r.secondAdditional * infFac,
  });
  const r = cppCombinedSurvivorPension({
    survivorAge,
    survivorBirthYear: birthYear,
    ownRetirementCommencementYear: commencementYear,
    deceasedPortions: scale(dRec),
    survivorOwnUnadjustedPortions: scale(sRec),
    survivorBaseCeiling: annualBaseCeiling,
    flatRate: ctx.ty.cppSurvFlat * infFac,
  });
  if (r.status === "unsupported") {
    const code: CppS58UnsupportedCode =
      r.branch === "s58(2)(b)"
        ? "S58_2_B"
        : r.branch === "s58(2)(d)"
          ? "S58_2_D"
          : r.branch === "negative-base-ceiling-room"
            ? "NEGATIVE_BASE_CEILING_ROOM"
            : "INVALID_COMPONENT_INPUTS";
    return unsupported(code, r.reason);
  }
  return {
    status: "computed",
    branch: r.branch,
    annualSurvivorPension: r.survivorPension,
    annualBaseCeiling,
    baseCeilingYear,
    ledger: {
      base: r.components.base.amount,
      firstAdditional: r.components.firstAdditional.amount,
      secondAdditional: r.components.secondAdditional.amount,
      flatRateTerm: r.flatRateTerm,
      baseCeilingTrim: r.baseCeilingTrim,
    },
    // A projected value is in play when the ceiling year has no published
    // YMPE, when the ceiling is carried forward under s.45(2), or when the
    // component amounts themselves are indexed by the plan's inflation factor.
    limitations: cppS58Limitations(
      r.branch,
      baseCeilingYear > Math.max(...Object.keys(CPP_YMPE_PUBLISHED).map(Number)) ||
        payableYear > baseCeilingYear ||
        infFac !== 1,
    ),
  };
}
